# TKS ERP Worker (release 0.46.0)

This folder is the source of the staging and production Workers. Staging runs this release. `src/`, `public/` and `preview/` at the repository root are the older Phase 5 version and are not deployed.

It was recovered on 29 December 2026 from the deployed Cloudflare Worker because Phases 6 to 30 had never been pushed. The recovered build was byte-for-byte identical to that deployment (hash under `previous` in `release.lock.json`).

Not recovered: the original test suite, the individual migrations for Phases 6 to 30, and their commit history. If you still have them, add them.

```sh
npm run worker:build   # writes dist/worker.mjs
npm run worker:test    # release, schema and control tests
```

- `src/NN-name.js` files are joined in filename order and share one scope. Keep the number prefixes. They are not standalone modules.
- `migrations/0001_baseline_0_30_0.sql` is for new, empty databases only. Never apply it to the current staging database.
- `AUTH_PEPPER` is a Cloudflare secret. Losing or changing it makes every stored password and two-step secret unusable. Never commit it.
- When a change is meant to alter the bundle, update `release.lock.json` in the same commit.

## Release 0.31.0: second-person control

- Concessions, tuition, and administrator or accountant accounts change only after a second person approves. Database triggers enforce this as well as the API.
- For a new or reset privileged account, the requester sees the temporary password and the approver sees an activation code. Both are needed.
- Administrators and accountants must set up two-step sign-in before they can do anything else.
- The activity log stores old and new values for students, classes and account access.
- `public/qr.js` is qrcode-generator 2.x by Kazuhiko Arase, MIT licence.

Deploy order: back up, apply the new migrations in number order, then deploy the Worker. The older Worker keeps running after the migration, but its direct fee and concession edits are refused.

Not covered: two colluding people, or someone with direct Cloudflare access, can still bypass these controls. A school with one administrator and no accountant needs the operator to add the second administrator.

## Release 0.32.0: students and parents

- Students have date of birth, gender and address. Guardians are separate records with phone numbers, shared by brothers and sisters.
- Phones are stored in international format. Families are matched by the same guardian name and phone, at admission and in bulk import.
- One parent account can hold up to 10 children. The browser names the child on every request (`X-TKS-Student`) and the server checks the link each time.
- Teachers see only emergency contacts for their own classes. Accountants see phones but not date of birth or address.
- Medical notes and B-Form or CNIC numbers are deliberately not collected. Add them only after a privacy decision by the school.
- Contact changes are kept in the permanent activity log, including old phone numbers.

After deploying, existing students still have no phone number. Use the "No phone recorded" filter in the student directory to complete them.

## Release 0.33.0: fee types and early challans

- A challan can hold tuition plus any number of other fees (admission, exam, transport, annual, lab, fine). Each fee is stored as its own line and printed on the challan.
- A fee is charged to the whole school, chosen classes or chosen students, once or every month. Adding or stopping a fee needs a second person.
- A fee approved after a month's challans are out is added to each student's next challan, marked with the month it belongs to. Issued challans never change.
- Challans can be made for this month and up to three months ahead. Finish class promotions before billing a new session.
- Money received before a challan's month starts is held in student advances. It moves to fee receivables on the first day of that month. Before then it can be reversed in full but not part refunded.
- Concessions apply to tuition only. There are no automatic late fines, and students who have left are not billed.
- Challans issued before this release have no fee lines and still print as one tuition amount.
- D1 allows at most five parts in one `UNION`. Ordinary SQLite does not enforce this, so a test checks every view and trigger.

## Release 0.34.0: reviewed results and locked attendance

- A completed result is sent for review. Marks are locked while it waits, and families see it only after a different administrator approves. An administrator who entered marks in that exam cannot approve it.
- A published mark can be corrected with a reason and a second person's approval. The `marks` table keeps the first published value. Read results from the `marks_current` view, never from `marks`.
- Report cards show grades from the approved school policy. The scale is saved with the result at approval, so later policy changes do not alter old report cards. Results published before this release have no saved scale and show percentages only.
- Attendance is open for today and the previous three days. Older dates change only through an approved request, enforced by database triggers.
- Every student on the class list still needs a mark in every subject. There is no separate "absent from exam" entry yet.

A school with one administrator can approve what teachers send, but cannot approve that administrator's own requests. Add a second administrator first.

## Releasing to staging

Sign in once with `npx wrangler@4 login`, then:

```sh
npm run backup          # saves a checked backup, changes nothing
npm run release:check   # checks only, changes nothing
npm run release         # backup, missing migrations, deploy, live check
```

- The script stops if the build differs from `release.lock.json`, if a school is not marked synthetic, or if record counts change.
- It prints a Cloudflare restore point before the first change. That is the quickest way to undo database changes: `npx wrangler@4 d1 time-travel restore tks-erp-staging --bookmark=...`. Then run `npx wrangler@4 rollback` for the Worker.
- Backups go to `backups/`, which Git ignores. They hold password hashes and personal data, so store them privately.
- A raw `wrangler d1 export` file cannot be restored as it is: it inserts rows before the tables and indexes they need. The release script fixes this. For an export made by hand, run `node worker/backup.mjs export.sql restorable.sql`.
- To restore into a new empty database: `npx wrangler@4 d1 execute <new-name> --remote --file restorable.sql`.

## Release 0.35.0: portal design and faster daily work

No database change. `public/design.css` loads last and holds the look for light and dark. The device setting chooses the appearance; there is no switch inside the app.

- Colours in the older `style.css` get a dark version at build time from `dark.mjs`. Do not write dark rules by hand there. Printed challans and report cards always stay white.
- Attendance uses one tap per student, "Mark the rest present", and keys P, A, L and V. Marks accept Enter to move down and a paste from Excel. Unsaved work shows in a save bar.
- Dashboard numbers, chart days and class bars open the records behind them. Table headings sort the rows on screen only, not other pages of a register.
- Search filters while typing. Ctrl+K also finds students.
- Menu counts load after someone uses the portal, at most once a minute, and never on a timer. A timer would stop idle sessions from signing out.

The design follows the principles in the `apple-design` skill (MIT). No Apple artwork, fonts or text is included.

## Release 0.36.0: large schools

Tested with 5,000 students, 60,000 challans, 750,000 attendance records and 5,000 parent accounts.

- The session rollover takes one decision per class plus up to 500 named exceptions, for up to 15,000 active students. Roll numbers stay when free and are renumbered when taken. `admin_batch_seals` makes the database check the complete plan before anyone moves.
- Run the rollover before the school day starts. It refuses to run when attendance or marks are already dated today.
- One notice can reach 25,000 accounts.
- Closing a month stores its balances in `finance_period_snapshots`. Later finance reports start from there. The nightly check recalculates them from the ledger and reports any difference. Schools that never close a month still get correct reports, but they slow down as history grows.
- Accounts, the activity log and exams open in pages or by class. A school above 300 students starts attendance from a list of classes. Lists without pages stop at 1,000 records.
- D1 accepts at most 100 bound values in one statement. Pass longer lists as one JSON value and read them with `json_each`.

## Release 0.36.1: code checks and release from GitHub

Behaviour is the same as 0.36.0. Unused code was removed and a few types were written down.

- Run `npm ci` once, then `npm run lint`. It joins `src/` the way the build does, runs ESLint and the TypeScript checker, and reports the original file and line. It catches unknown names, wrong properties, and database or other async calls without `await`.
- Database rows have no types yet, so a misspelled column is still found by the tests, not by the checker.
- GitHub runs these checks and all tests on every push and pull request. Actions are pinned to exact commits. Dependabot proposes updates once a month.

### Turning on the release from GitHub

1. In Cloudflare, create an API token for this account only, with Workers Scripts: Edit and D1: Edit.
2. In GitHub, open Settings, Environments and create `staging`. Add yourself as a required reviewer, and allow only the `main` branch.
3. In that environment, add the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
4. In Settings, Secrets and variables, Actions, Variables, add `STAGING_RELEASE` with the value `on`.

After that, every push to `main` that passes the checks waits for your approval and then runs `npm run release`. Without the variable the release job is skipped.

This repository is public, so its logs are public. The release hides record counts and signed links there, checks the backup, and deletes it. The undo is the Cloudflare restore point printed in the log. Run `npm run backup` on your own computer when you want a copy to keep.

## Release 0.37.0: bank statement import

- Finance, Bank reconciliation reads the bank's CSV file in the browser (`public/bank.js`). It finds the heading and columns, accepts common date and amount forms, and follows the running balance row by row. A row that does not add up stops the import. Excel and PDF files are not read; save them as CSV first.
- One statement covers one month and holds up to 2,000 lines. Without a balance column, the opening and closing balances must be typed and must agree.
- The ledger holds whole rupees. A line with paisa becomes the change in the rounded balance, so whole-rupee deposits stay exact and the total equals the rounded closing balance. The bank's own amount is kept in the line's reference.
- "Find matches" proposes a pair only when the amount is equal and nothing else fits: first by transaction or receipt number, then by a date within five days. A person confirms every set. Up to 500 pairs are shown at a time.
- `finance_bank_match_sets` checks a set once as a whole. `finance_bank_match_open` holds a row only while a checked set is written. The matching and finalization rules are the same as before.
- One bank line matches one ledger entry. A single deposit that covers several receipts is not split yet.

## Release 0.38.0: production mode

- One deployment is either staging or production. `SCHOOL_MODE` in `wrangler.jsonc` tells the Worker and `deployment_mode` tells the database. If they differ, nobody can sign in and `/health` fails. The database mode is chosen while it is empty and cannot change later.
- Production drops the demo wording and stamps, and accepts only real email addresses. Staging still accepts only `.invalid` addresses.
- A new production database shows a setup page once. It needs `SETUP_CODE` and creates the school with two administrators. Each gets a temporary password.
- `AUTH_PEPPER` is written once by the first release and never replaced. `secret_check` lets `/health` notice a changed value. Keep the original in a password manager: without it, no stored password or two-step code works.

### First production release

1. Make the repository private, or move the project to one that is. Check that required reviewers still work on that GitHub plan.
2. Create the D1 database `tks-erp-production` and write its id in `wrangler.jsonc`.
3. In GitHub, create the environment `production` with a required reviewer and only the `main` branch. Add `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `AUTH_PEPPER` (64 or more random characters) and `SETUP_CODE` (24 or more).
4. Add the repository variable `PRODUCTION_RELEASE` with the value `on`.
5. Run the workflow by hand on `main` with "Release to the real school" ticked, and approve it.
6. Open the new address, enter the setup code, and create the school. Then delete the `SETUP_CODE` secret.

A push never releases production. `npm run backup -- --production` saves a checked backup on your own computer.

## Release 0.39.0: daily cash and the school logo

- Finance, Daily cash shows the cash at the start of the day, what came in and went out, and what should be in hand. The accountant enters how many of each note there are. A difference needs a note.
- Another administrator confirms or rejects the count, and writes what was decided when the cash did not match. The person who counted cannot confirm. Counts and decisions cannot be edited or deleted.
- The expected amount is the ledger's cash balance through that day. The database recalculates it when the count is saved, so a receipt recorded during counting stops the save.
- Days are counted in order, one accepted count per day. Days with cash movement and no count are listed, starting from the first count.
- A cash entry that is dated on a counted day but recorded afterwards is not blocked. It is shown as "Changed later" on that count.
- A confirmed difference does not change the ledger. "Record the difference" opens a prepared voucher that needs approval like any other.
- The Knowledge School logo (`public/logo.svg`, supplied by the client) is on the sign-in pages, the menu, the app icon and every printed document.

## Release 0.40.0: faster page changes

No database change.

- The Worker now runs beside its database in Singapore (`placement` in `wrangler.jsonc`). From Lahore each database question took about 0.36 seconds, and a page asks several in a row. Create the production database with the location hint `apac`, check its region, and change `placement` if it is not Singapore.
- Changing page keeps the menu and top bar in place. The old page fades, and placeholders appear only after 0.3 seconds.
- A page opened in the last five minutes shows at once from the tab's memory and is then refreshed. It cannot be clicked until the fresh records arrive. Nothing is written to the device. Any save, sign-out or reload empties the memory. Setup, readiness, security and batch pages never use it.

## Release 0.41.0: school colours and a vector logo

No database change.

- `public/logo.svg` is traced from the artwork the client supplied, so it stays sharp on screens, phones and paper. `public/feather.svg` is the feather from it. Do not recolour or crop the logo. The app icon shows the letters and feather only, because the small text cannot be read at that size.
- Red marks the main action and the current menu item. Gold is for the feather, charts and icons. Problems, absences and overdue fees are plum, so red never means both "press here" and "something is wrong". Every status also has its word.
- All colours are at the top of `public/design.css`, for light and dark. Text has a contrast of at least 4.5 to 1 on both.

## Release 0.41.1: finance approvals open again

The Review and Details buttons in the finance approval register did nothing, because the academic approvals code took every action whose name begins with `review`. No database change, and waiting requests are unaffected. A test now checks that no group of actions hides another action.

## Release 0.42.0: one administrator, no student or parent sign-in

Migration `0010_one_administrator.sql` adds `approval_policy`, one row per school. Every existing school, and every school created by setup, gets one administrator and no family sign-in.

- **The administrator's own work applies at once:** vouchers, salaries, payments, refunds, reversals, month close, bank month, cash count, tuition, concessions, extra fees, results, corrections, old attendance, leave, stock, notices, staff accounts and settings. The request and the decision are both still written with the administrator's name, so the records and the activity log stay complete. If the database refuses an entry, nothing is posted and the request is closed.
- **Accountants and teachers** still send the same requests as before, and the administrator approves them.
- **One administrator:** the database refuses a second active administrator and refuses to switch off the last one. An extra administrator that already exists keeps working until it is disabled in User access.
- **Students and parents** cannot sign in, and no such login can be created. Student, guardian and contact records are untouched. Notices go to staff only.
- **What this gives up:** nobody checks the administrator's own entries. Review the activity log and the month close regularly. Keep the recovery codes safe, because no other account can reset the administrator.
- A school without a row in `approval_policy` keeps the two-person rule, and the older tests still cover it.

## Release 0.43.0: teachers see their classes' challans

Teachers have Fees & challans in their menu. It lists the challans of students in the classes assigned to them, with paid, balance and status, and prints them. They cannot record payments, generate challans, or open receipts, outstanding dues, the collection register or fee types. The server enforces this by class assignment. No database change.

## Release 0.44.0: a director, simple screens and monthly salaries

Migration `0011_director_and_salaries.sql` adds `school_director` and the salary tables. On staging the second administrator account becomes the director. Setup of a new school asks for both people.

- **The director** sees everything and decides everything that changes money: salaries, expenses, discounts, monthly and extra fees, cancelled receipts, refunds, ledger entries, month close, accountant and administrator logins, and cash counts that do not match. What the director enters applies at once.
- **The administrator** does the daily work, which applies at once: taking fees, admissions, attendance, results, homework, notices, leave and stock. Money changes wait in Requests. The administrator cannot approve them, cannot approve the accountant's, and cannot disable, reset or sign out the director. Database triggers enforce this as well as the API.
- **Lost passwords:** the director can give the administrator a new one, and can replace the administrator. Nobody inside the portal can reset the director.
- **Salaries:** enter each person's salary once. Absences come from the staff register and cut one thirtieth of the salary a day, which the office can change. One list goes to the director each month. After approval the office pays each person with one button and prints a slip. Each person can be on one list a month. Posting still goes through the approval tables, so the ledger and the month close are unchanged.
- **Screens:** five menu items for each role (Home, and the four used most). Everything else is under More, and rarely used tools are under "Tools for special work". Nothing was removed except the attendance chart and the class fee chart on the old overview; both figures are in Reports.
- **What software cannot see:** cash that is taken and never entered. The student still shows as owing, so the director should compare that list with a few parents every month.
- A school without a row in `school_director` keeps its earlier rules.

## Release 0.45.0: everything visible, everything connected

Migration `0012_connected_records.sql` adds salary advances.

- **Menu:** the "More" page is gone. Each area is in the menu on a computer and a tile on Home on a phone, and the pages inside an area are tabs at its top. Areas are listed once, in `areas()` in `app.js`.
- **Home** lists the jobs still to do (challans, attendance, salaries, cash count), each with its button, and the current figure of every area.
- **One page for a student** (fees, family, attendance, results, changes) and **one for a staff member** (salary, absence, advances, leave, classes, login). Lists, fees, the salary sheet and search all open them.
- **Connected records:** adding a student makes this month's challan, unless a discount is still waiting for the director. Marking a staff member absent fills the cut on the salary sheet.
- **Salary sheet:** one line for each person with salary, absent days, cut, advance, extra and the amount they get, a total, three steps (check, approve, pay), and a print with a signature column.
- **Advances** are asked for from the sheet, approved by the director, leave the cash at once, and come back out of later salaries: at most half a salary a month unless the office changes it. In the books an advance is a salary expense on the day it is given, so the later salary is posted without it and nothing is counted twice.
- **Cash book:** opening, in, out and closing for any day, each entry with the person who entered it.
- **Staff attendance** is one tap for each person, or everyone at once. Earlier marks stay in the history.

## Release 0.46.0: ID cards and certificates

Migration `0013_cards_certificates.sql` adds student photos and certificates.

- **Photos:** the administrator takes or chooses a photo on the student's page or on the ID cards page. The browser crops it to 320 by 400 and sends a JPEG of at most about 60 KB, kept in `student_photos`. Real photos of children belong only on the production system.
- **ID cards** (Students, ID cards): a whole class or one student. Front and back print side by side at bank-card size (85.6 by 54 mm), five students on an A4 page. Missing details print as an empty box or line to fill in by hand.
- **Certificates** (Students, Certificates, or the student's page): leaving (`LC-2027-0001`) and character (`CC-2027-0001`). The details are saved as they were on the day, so a later copy is the same. A certificate can be cancelled with a reason, never edited or deleted, and its number is not used again.
- A leaving certificate also marks an active student as left, and states fees that are not paid. A missing birthday is asked for once and kept in the student's record.
- The administrator and the director make certificates. The accountant can print them. Teachers see neither page. Everything is in Activity.
