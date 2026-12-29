# The Knowledge School ERP — independent development project

> **Live staging code is in [`worker/`](worker/README.md) (release 0.36.0, not deployed yet; staging runs 0.30.0).** The rest of this README describes the older Phase 5 version, which is not deployed.

An original TKS-inspired school management portal developed for a prospective client campus, with a burgundy/navy visual system. This is **not the official TKS network portal**. The campus name, logo approval, grading policy and operational requirements still need confirmation.

## Milestone 1: actual local full-stack foundation

The included application is not the earlier browser-local prototype. It uses a Node.js 24 HTTP server and a persistent relational SQLite database, with server-validated request bodies and password authentication. It is a development build; **no official school records or production credentials are included or permitted in this public repository.**

### Run the synthetic demo locally

Use Node.js 24 or later. No third-party runtime packages are required.

```sh
# Unique password for fictional demo accounts only.
# Set this environment variable before running the seed command.
export TKS_DEMO_PASSWORD='replace-with-your-own-long-demo-password'
npm run seed:demo
npm start
```

Open http://127.0.0.1:3000. Sign in using the password chosen at seed time and one of these fictional account addresses:

- `admin@demo.invalid`
- `accountant@demo.invalid`
- `teacher@demo.invalid`
- `student@demo.invalid`
- `parent@demo.invalid`

The seed refuses to overwrite a nonempty database. For another clean demo, choose a separate `DB_PATH` before seeding and starting. The database and local environment files are ignored by Git. Never use the sample password shown in this documentation.

```sh
npm run check
npm test
```

The tests exercise actual HTTP requests against a temporary database, role/tenant isolation, class admissions, billing idempotency, partial payment validation, attendance, publication, logout and CSRF origin checks.

## Implemented in this milestone

- Authenticated admin, accountant, teacher, student and parent sessions
- School-scoped relational schema, multiple class sections, admissions and student directory
- Class-wise attendance entry and parent view
- Duplicate-safe monthly challans, concessions, partial payments, receipt ledger and three-copy printer layout
- Assessment creation, subject marks, publish-complete and lock-published workflow, printable report cards
- Server-side permission checks, scoped queries, transaction-backed writes and activity events
- TKS-inspired responsive web UI and Docker development build

## Architecture and stage boundaries

The first runnable foundation uses Node's built-in HTTP and SQLite so it can be tested without external dependencies or a cloud account. SQL schema constraints are tenant-aware. **The intended AWS production database is PostgreSQL on RDS, not SQLite**. The file `db/postgresql-schema.draft.sql` is a starting migration only; it is untested on PostgreSQL and there is no PostgreSQL runtime adapter yet. AWS, Cognito, real account provisioning, object storage and production launch remain pending. Production startup is deliberately disabled.

The public repository is for synthetic development data only. For actual school use, use a private repository and a school-authorized environment, and complete a security review and data protection assessment before any real records are collected.

See [roadmap](docs/ROADMAP.md) and [security/deployment checklist](docs/PRODUCTION.md).

## Private development preview

The `preview/` adapter runs the shared frontend using a Cloudflare Worker and a D1-compatible SQL database, solely for private synthetic-data testing. It provides a role chooser instead of the real server's credentialed sign-in. **Do not expose this adapter to school users or load real records.** The production server remains separate.

Build with `node preview/build.mjs dist/server/index.js`. Provision a private D1 database with `db/schema.sql` (omit the SQLite PRAGMA for D1 and apply statements as schema migrations). The initial seed is created at the first role login; subsequent changes persist. Run `npm test` to verify the production-development server and preview adapter locally (the preview test uses a SQLite D1-compatible shim, not the live hosting provider).

## Phase 2 — Accounts office and student records
- Three finance workspaces: monthly challans, current outstanding invoices through a selected billing period, and actual payments by payment date/month.
- Filter by class, status, payment method and search; download the matching financial register as CSV (spreadsheet formula text is escaped). Print the displayed challans, individual receipts and outstanding register.
- Administrator-only student profile and concession editing, plus class room, capacity and tuition settings. Existing invoice amounts remain unchanged; new settings apply to new invoices.
- Whole-school generation uses one idempotent SQL INSERT SELECT in the staging adapter; duplicate student/month invoices are skipped.
- Both backends implement role and school scoping; tests cover immutable historical billing, new tuition/concession values, out-of-period payments, reporting authorization and generation idempotency.
- Local visual QA: `npm run preview:local` (disposable SQLite database, synthetic role picker, not suitable for live pupils).

Pending: configurable fee heads, financial reversals/refunds and payment-provider integration; enrollment history/transfer/promotion, term-based academics, staff and timetable, production identity, Postgres and AWS.

## Phase 3 — usability, academic operations and QA
- Separate task-focused administration, accounts, teacher and student/parent dashboards; grouped navigation, current local date and contextual student details.
- Teacher account directory with class assignment management; existing teacher identities only. Assignment governs class access. Account provisioning, HR and payroll remain separate future milestones.
- Weekly/day timetable, class filtering, create/edit/archive periods, teacher choices constrained by assigned sections. Server-side atomic overlap rejection for teacher, class or room.
- Homework diary with create/edit/archive, class-scoped visibility, and author/admin edit permissions. Existing staging users receive a one-time fictional academic seed.
- Payment recording now uses an optional stable UUID request key from the UI to prevent duplicate submissions/retries. Replaying the same payload returns the original receipt; conflicting reuse is rejected.
- Attendance changes and marks survive search rerenders; unsaved changes prompt before leaving; bounded preview SQL batches. Published exams use stored marks to maintain historical pupil membership rather than current class enrollment.
- Append-only migration in `db/migrations/0001_academic_operations.sql`; verified it preserves existing challan rows. Tests exercise both the credentialed SQL server and D1-compatible SQLite preview adapter. Browser QA was performed on the disposable local preview, not on real pupil accounts.

## Phase 4 — administration lifecycle and records

- One shared SQL administrative API backs both the credentialed development server and D1 preview adapter. Admissions enforce capacity at write time, duplicate admission/roll constraints and no future admission date.
- Student directory has enrollment status filters and a chronological lifecycle register. Transfer, promotion, withdrawal and reactivation require a reason and append an audit event in the same transaction. No pupil, submitted result, issued invoice or receipt is deleted.
- Date-based rosters reconstruct past class and enrollment status. Published results remain visible to the linked family after transfer; former roster marks remain visible to the teacher authorized for the examination's class. Active class feeds stop after withdrawal. A movement is effective on the current Karachi school day; one movement/day is allowed and records already posted for that day or later block it. Future-scheduled transitions are not implemented; bulk annual rollover is covered below.
- Personnel directory manages teaching/non-teaching profiles, optionally links an existing teacher account, and supports archive/restore. This is distinct from user provisioning and payroll; archive does not revoke login.
- Enrollment reports provide current section occupancy, active/inactive counts, capacity, available seats, CSV export and a printable register.
- Migration `0002_admin_lifecycle.sql` adds history and staff tables without rewriting existing data. The existing PostgreSQL draft is not a production migration; a reviewed port, authentication/provisioning, backup/recovery, load/security testing and school sign-off remain prerequisites.
- The test suite includes both adapters, race-safe admissions, historical record retention, role enforcement, movement conflicts, staff archive/restore and migration preservation. Synthetic data only. The new phase does not expand accounting or finance.

## Phase 5 — validated bulk administration and access management

- Import Excel-compatible UTF-8 CSV using the provided template (up to 500 records per batch). The entire file is checked; validation errors do not create partial records. Commit rechecks the plan fingerprint and database constraints within a transaction.
- Batch promotions support selecting multiple learners, destination sections and explicit rolls. Year rollover supports promote, retain and graduate outcomes for all active learners (up to 1,000 per rollover), stores from/to session and placement history, and archives rather than deletes old active timetable/homework entries. The current Karachi school day is the effective date; posted attendance/marks or another same-day movement block the operation. A second school-wide rollover on the same day is rejected. Future-scheduled rollover, roll reuse by inactive students, multi-campus sessions and native XLSX ingestion are not implemented.
- User access management provisions non-administrator roles, links family accounts to an existing student, supports disable/re-enable and password reset without deleting records, revokes existing sessions, and forces temporary credential rotation in the credentialed server. Private staging accepts fictional addresses only and cannot provision usable credentials; the demo role accounts are protected.
- See [external workflow reference](docs/UPSTREAM_REFERENCE.md). No upstream PHP or dependencies were copied.
- Existing issued challan and published assessment session context is preserved after rollover. Production database migration, private school approval, backup/restore, TLS, monitoring, load and independent security tests remain required before real data.
