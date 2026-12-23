# Production / AWS architecture checklist

This is a design target, not deployed resources or an AWS bill estimate.

- A school-authorized account owner manages AWS billing, the domain and access. Private repository for production code/configurations; no personal data or credentials in Git.
- RDS PostgreSQL in private networking; use parameterized queries, migrations, database credentials through AWS Secrets Manager or a managed secret store, and encryption in transit/at rest. Port the SQLite access layer to a PostgreSQL driver; validate transaction isolation in staging. The provided PostgreSQL DDL is only a draft.
- EC2 or a container service behind HTTPS; app service with least-privilege IAM and restricted inbound network access. Disable direct exposure of database ports. Use a separate staging environment.
- Cognito or another school-approved identity provider. Verify signed tokens server-side and enforce school/campus and role scopes; provision identities through a school-controlled workflow.
- S3 private bucket for attachments with size/type validation, short-lived URLs, tenant-scoped object paths, lifecycle policy and backup/restore procedures.
- CloudWatch logs/health, alerts and cost budgets. Avoid logging names, raw credentials, session tokens or student details. Budget alarms are notifications, not a spending cap.
- Restrictive HTTPS cookie settings, secret rotation, session expiry, CSRF, account lockout/monitoring, audit retention, vulnerability testing.
- Payment recording is not online bank/payment processing. Integrations require approved providers and controls.
- Biometric attendance is not enabled: use approved event-only integration with vendor/hardware validation and school-authorized privacy procedures. Do not store fingerprints or facial templates.
- Complete school data privacy review, least privilege, access review, backup restoration test and UAT before making real records available.
- Free credits are time/usage limited; confirm cost estimates and budget approvals before provisioning paid services.

The current development server refuses production-mode startup by design; the Dockerfile is a synthetic development image only, not an approved production deployment.
