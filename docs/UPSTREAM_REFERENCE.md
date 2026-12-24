# External reference: Laravel School Management System (LAVSMS)

Reviewed: https://github.com/4jean/lav_sms, upstream master tree at `10a2e962686da88bd7bc20135c75032367cc0750`.
License: MIT, copyright 2021 Chinedu Okemiri (https://github.com/4jean/lav_sms/blob/master/LICENSE).

The TKS implementation remains original Node.js/SQLite/D1 code. No PHP, Laravel dependencies, proprietary UI, default credentials, or upstream destructive routines have been included. Reference material:
- PromotionController: workflow for selecting learners and recording promotion, retention, and graduation for consecutive school sessions.
- StudentRecordController: separate enrollment records and role-limited family visibility.
- UserController: distinct role accounts and personnel records.

The batch implementation uses a two-stage validation/commit with an input fingerprint, one transaction, immutable operation and placement records, collision/capacity checks, and no deletion of historical academic or financial records. The upstream's password defaults, deletion of old marks and destructive promotion reset are intentionally not adopted. Real login provisioning uses randomly generated temporary credentials and forced rotation; the hosted private demonstration creates synthetic metadata only.
