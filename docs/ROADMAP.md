# Delivery roadmap

## Foundation (this commit)
Authenticated server, local relational database, school scoping, core academic and finance flows. Fictional accounts only.

## Milestone 2 — production data and identity
- PostgreSQL driver and migrations; validate against RDS or equivalent staging PostgreSQL.
- School and campus entities; class/section enrollment histories; student promotion and transfer.
- Account provisioning/invitation, password reset, session revocation, MFA and separate parent-child relations; multi-child families.
- Immutable payment ledger, safe reversal/refund workflows, receipt numbering and financial audit reconciliation; configurable fee heads, arrears rules and discounts.
- Configurable exam grading, promotion rules, term/year structure, assessments, reports.
- Tests spanning cross-tenant writes, concurrency, payment idempotency, authorization and disaster recovery.

## Milestone 3 — school operations
- Homework and timetable, class assignments and conflict checks.
- Staff HR, payroll and expenses.
- Library, transport, notices and leave.
- Optional ID cards/certificates and bulk import/export with preview/validation.
- Device-specific attendance events after school authorization: import only event ID, student/staff identifier, timestamp and status; no fingerprint/facial templates.

## Milestone 4 — pilot and launch
- Establish actual campus scope, current fee policies and school-approved brand assets.
- UAT on a synthetic test tenant; real data onboarding only under approved access and privacy process.
- Monitoring, backups and tested restores; documented support and change control.
- Integration and subscription contract scope, school-specific acceptance criteria.

## Phase 2 delivery (implemented)
Accounts workflows now include current outstanding balances by billing period, receipts by actual payment month, class-wise collection, CSV export and printable outstanding reports. Class tuition/capacity settings and student profile/concessions can be edited by administrators; historical invoice amounts are preserved. The hosted preview and the credentialed Node development server share the frontend and matching workflow tests. No real data, no payment gateway, no AWS deployment.
