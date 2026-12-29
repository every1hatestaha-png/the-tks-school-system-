# TKS ERP Worker (release 0.33.0)

This folder is the source of the staging Worker. Staging still runs 0.30.0 until 0.33.0 is deployed. `src/`, `public/` and `preview/` at the repository root are the older Phase 5 version and are not deployed.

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
