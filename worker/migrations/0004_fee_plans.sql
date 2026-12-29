-- Phase 4: several fee types on one challan, approved fee plans, and billing before the month starts.
-- Forward only. Issued challans, receipts and past postings keep their amounts and dates.

CREATE TABLE fee_heads(
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL REFERENCES schools(id),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 2 AND 60 AND lower(trim(name)) NOT IN('tuition','monthly tuition')),
 created_by TEXT NOT NULL,created_at TEXT NOT NULL,
 UNIQUE(school_id,id),FOREIGN KEY(school_id,created_by) REFERENCES users(school_id,id)
);

CREATE UNIQUE INDEX fee_heads_name ON fee_heads(school_id,lower(name));

-- One approved plan can cover the whole school, some sections or some students.
CREATE TABLE fee_plans(
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL,head_id TEXT NOT NULL,
 audience TEXT NOT NULL CHECK(audience IN('school','classes','students')),
 amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount BETWEEN 1 AND 10000000),
 from_month TEXT NOT NULL CHECK(from_month GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]'),
 to_month TEXT CHECK(to_month IS NULL OR (to_month GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]' AND to_month>=from_month)),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),
 created_by TEXT NOT NULL,created_at TEXT NOT NULL,
 UNIQUE(school_id,id),FOREIGN KEY(school_id,head_id) REFERENCES fee_heads(school_id,id),FOREIGN KEY(school_id,created_by) REFERENCES users(school_id,id)
);

CREATE TABLE fee_plan_targets(
 school_id TEXT NOT NULL,plan_id TEXT NOT NULL,target_id TEXT NOT NULL,PRIMARY KEY(school_id,plan_id,target_id),
 FOREIGN KEY(school_id,plan_id) REFERENCES fee_plans(school_id,id)
);

-- Ends a plan after a month, for everyone or for one student or section.
CREATE TABLE fee_plan_stops(
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL,plan_id TEXT NOT NULL,target_id TEXT,
 last_month TEXT NOT NULL CHECK(last_month GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]'),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),
 created_by TEXT NOT NULL,created_at TEXT NOT NULL,
 FOREIGN KEY(school_id,plan_id) REFERENCES fee_plans(school_id,id),FOREIGN KEY(school_id,created_by) REFERENCES users(school_id,id)
);

CREATE INDEX fee_plan_stops_plan ON fee_plan_stops(school_id,plan_id);

CREATE TABLE fee_plan_decisions(
 subject_id TEXT PRIMARY KEY,school_id TEXT NOT NULL,
 decision TEXT NOT NULL CHECK(decision IN('approved','rejected','withdrawn')),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),
 decided_by TEXT NOT NULL,decided_at TEXT NOT NULL,
 FOREIGN KEY(school_id,decided_by) REFERENCES users(school_id,id)
);

CREATE TABLE challan_lines(
 school_id TEXT NOT NULL,challan_id TEXT NOT NULL,line_no INTEGER NOT NULL CHECK(line_no>=1),
 student_id TEXT NOT NULL,name TEXT NOT NULL,plan_id TEXT,for_month TEXT NOT NULL,
 amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount>=0),
 concession INTEGER NOT NULL DEFAULT 0 CHECK(concession BETWEEN 0 AND amount),
 PRIMARY KEY(school_id,challan_id,line_no),UNIQUE(school_id,student_id,plan_id,for_month),
 FOREIGN KEY(school_id,challan_id) REFERENCES challans(school_id,id),
 FOREIGN KEY(school_id,plan_id) REFERENCES fee_plans(school_id,id)
);

-- Written last in every billing batch. It refuses the whole batch unless each new challan equals its lines.
CREATE TABLE billing_runs(
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL,month TEXT NOT NULL,due_date TEXT NOT NULL,class_id TEXT,
 challans INTEGER NOT NULL CHECK(challans>=0),total INTEGER NOT NULL CHECK(total>=0),
 actor_id TEXT NOT NULL,created_at TEXT NOT NULL,FOREIGN KEY(school_id,actor_id) REFERENCES users(school_id,id)
);

CREATE VIEW fee_plan_status AS
 SELECT p.*,h.name AS head_name,COALESCE(d.decision,'pending') AS status,d.decided_by,d.decided_at FROM fee_plans p
 JOIN fee_heads h ON h.school_id=p.school_id AND h.id=p.head_id LEFT JOIN fee_plan_decisions d ON d.subject_id=p.id;

CREATE VIEW fee_plan_stop_status AS
 SELECT s.*,COALESCE(d.decision,'pending') AS status,d.decided_by,d.decided_at FROM fee_plan_stops s LEFT JOIN fee_plan_decisions d ON d.subject_id=s.id;

CREATE VIEW fee_plan_subjects AS
 SELECT id,school_id,'plan' AS kind,id AS plan_id,created_by,status FROM fee_plan_status
 UNION ALL SELECT id,school_id,'stop',plan_id,created_by,status FROM fee_plan_stop_status;

CREATE TRIGGER fee_plan_target_guard BEFORE INSERT ON fee_plan_targets WHEN NOT EXISTS(
 SELECT 1 FROM fee_plans p WHERE p.school_id=NEW.school_id AND p.id=NEW.plan_id AND (
 (p.audience='classes' AND EXISTS(SELECT 1 FROM classes c WHERE c.school_id=p.school_id AND c.id=NEW.target_id)) OR
 (p.audience='students' AND EXISTS(SELECT 1 FROM students s WHERE s.school_id=p.school_id AND s.id=NEW.target_id))))
 OR EXISTS(SELECT 1 FROM fee_plan_decisions d WHERE d.subject_id=NEW.plan_id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: fee plan target is not valid'); END;

CREATE TRIGGER fee_plan_decision_guard BEFORE INSERT ON fee_plan_decisions BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM fee_plan_subjects s WHERE s.school_id=NEW.school_id AND s.id=NEW.subject_id AND s.status='pending')
  THEN RAISE(ABORT,'constraint failed: control request is already decided') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM fee_plan_subjects s JOIN users u ON u.school_id=s.school_id AND u.id=NEW.decided_by AND u.active=1 JOIN users m ON m.school_id=s.school_id AND m.id=s.created_by
  WHERE s.school_id=NEW.school_id AND s.id=NEW.subject_id AND ((NEW.decision='withdrawn' AND u.id=s.created_by)
  OR (NEW.decision<>'withdrawn' AND u.role='admin' AND u.id<>s.created_by AND (NEW.decision='rejected' OR (m.active=1 AND m.role IN('admin','accountant'))))))
  THEN RAISE(ABORT,'constraint failed: fee plan needs a second person') END;
 SELECT CASE WHEN NEW.decision='approved' AND EXISTS(SELECT 1 FROM fee_plans p WHERE p.id=NEW.subject_id AND p.audience<>'school' AND NOT EXISTS(SELECT 1 FROM fee_plan_targets t WHERE t.school_id=p.school_id AND t.plan_id=p.id))
  THEN RAISE(ABORT,'constraint failed: fee plan target is not valid') END;
 END;

CREATE TRIGGER billing_run_guard BEFORE INSERT ON billing_runs
 WHEN NEW.challans<>(SELECT COUNT(*) FROM challans c WHERE c.school_id=NEW.school_id AND c.id>=NEW.id||'-' AND c.id<NEW.id||'.')
 OR NEW.total<>(SELECT COALESCE(SUM(c.gross-c.concession),0) FROM challans c WHERE c.school_id=NEW.school_id AND c.id>=NEW.id||'-' AND c.id<NEW.id||'.')
 OR EXISTS(SELECT 1 FROM challans c WHERE c.school_id=NEW.school_id AND c.id>=NEW.id||'-' AND c.id<NEW.id||'.' AND (
  c.gross<>COALESCE((SELECT SUM(l.amount) FROM challan_lines l WHERE l.school_id=c.school_id AND l.challan_id=c.id),-1)
  OR c.concession<>COALESCE((SELECT SUM(l.concession) FROM challan_lines l WHERE l.school_id=c.school_id AND l.challan_id=c.id),-1)))
 BEGIN SELECT RAISE(ABORT,'constraint failed: challan does not equal its fee lines'); END;

CREATE TRIGGER fee_heads_no_update BEFORE UPDATE ON fee_heads BEGIN SELECT RAISE(ABORT,'constraint failed: fee plan record is immutable'); END;

CREATE TRIGGER fee_heads_no_delete BEFORE DELETE ON fee_heads BEGIN SELECT RAISE(ABORT,'constraint failed: fee plan record is immutable'); END;

CREATE TRIGGER fee_plans_no_update BEFORE UPDATE ON fee_plans BEGIN SELECT RAISE(ABORT,'constraint failed: fee plan record is immutable'); END;

CREATE TRIGGER fee_plans_no_delete BEFORE DELETE ON fee_plans BEGIN SELECT RAISE(ABORT,'constraint failed: fee plan record is immutable'); END;

CREATE TRIGGER fee_plan_targets_no_update BEFORE UPDATE ON fee_plan_targets BEGIN SELECT RAISE(ABORT,'constraint failed: fee plan record is immutable'); END;

CREATE TRIGGER fee_plan_targets_no_delete BEFORE DELETE ON fee_plan_targets BEGIN SELECT RAISE(ABORT,'constraint failed: fee plan record is immutable'); END;

CREATE TRIGGER fee_plan_stops_no_update BEFORE UPDATE ON fee_plan_stops BEGIN SELECT RAISE(ABORT,'constraint failed: fee plan record is immutable'); END;

CREATE TRIGGER fee_plan_stops_no_delete BEFORE DELETE ON fee_plan_stops BEGIN SELECT RAISE(ABORT,'constraint failed: fee plan record is immutable'); END;

CREATE TRIGGER fee_plan_decisions_no_update BEFORE UPDATE ON fee_plan_decisions BEGIN SELECT RAISE(ABORT,'constraint failed: fee plan record is immutable'); END;

CREATE TRIGGER fee_plan_decisions_no_delete BEFORE DELETE ON fee_plan_decisions BEGIN SELECT RAISE(ABORT,'constraint failed: fee plan record is immutable'); END;

CREATE TRIGGER billing_runs_no_update BEFORE UPDATE ON billing_runs BEGIN SELECT RAISE(ABORT,'constraint failed: fee plan record is immutable'); END;

CREATE TRIGGER billing_runs_no_delete BEFORE DELETE ON billing_runs BEGIN SELECT RAISE(ABORT,'constraint failed: fee plan record is immutable'); END;

CREATE TRIGGER challan_lines_no_update BEFORE UPDATE ON challan_lines BEGIN SELECT RAISE(ABORT,'constraint failed: challan is immutable'); END;

CREATE TRIGGER challan_lines_no_delete BEFORE DELETE ON challan_lines BEGIN SELECT RAISE(ABORT,'constraint failed: challan is immutable'); END;

-- A challan may be paid from the day it is issued. Until its month starts the money is an advance, not fee income.
CREATE VIEW finance_prepaid_receipts AS
 SELECT p.id,p.school_id,p.receipt_no,p.amount,p.paid_on,c.month||'-01' AS applied_on,c.number,p.created_at,r.reversed_on,
 CASE WHEN r.id IS NULL OR r.reversed_on>=c.month||'-01' THEN 1 ELSE 0 END AS applies
 FROM payments p JOIN challans c ON c.school_id=p.school_id AND c.id=p.challan_id LEFT JOIN finance_payment_reversals r ON r.school_id=p.school_id AND r.payment_id=p.id
 WHERE p.paid_on<c.month||'-01';

DROP TRIGGER finance_receipt_after_bill_period;

CREATE TRIGGER finance_receipt_after_bill_period BEFORE INSERT ON payments
 WHEN NOT EXISTS(SELECT 1 FROM payments WHERE id=NEW.id)
 AND NEW.paid_on < (SELECT MIN(month||'-01',date(created_at,'+5 hours')) FROM challans WHERE school_id=NEW.school_id AND id=NEW.challan_id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: receipt precedes billing period'); END;

CREATE TRIGGER finance_refund_after_bill_period BEFORE INSERT ON finance_operations
 WHEN NEW.kind='fee_refund' AND EXISTS(SELECT 1 FROM payments p JOIN challans c ON c.school_id=p.school_id AND c.id=p.challan_id WHERE p.school_id=NEW.school_id AND p.id=NEW.target_id AND NEW.posted_on<c.month||'-01')
 BEGIN SELECT RAISE(ABORT,'constraint failed: early payment refund must wait for its month or be reversed in full'); END;

DROP VIEW finance_legacy_journal;

CREATE VIEW finance_legacy_journal AS SELECT 'bill:'||id AS event_id,school_id,month||'-01' AS posted_on,'Fee bill' AS kind,number AS document_no,'Monthly fees billed' AS description,'receivable' AS debit_account,'fee-income' AS credit_account,gross AS amount,id AS source_id,NULL AS reversal_no,'' AS external_reference,NULL AS actor_id,created_at,NULL AS original_document FROM challans WHERE gross>0
 UNION ALL
 SELECT 'discount:'||id,school_id,month||'-01','Concession',number,'Tuition concession','concessions','receivable',concession,id,NULL,'',NULL,created_at,NULL FROM challans WHERE concession>0
 UNION ALL
 SELECT 'receipt:'||id,school_id,paid_on,event_kind,receipt_no,CASE WHEN event_kind='Receipt' THEN 'Fee receipt' ELSE 'Receipt reversal' END,CASE WHEN amount>0 THEN CASE method WHEN 'Cash' THEN 'cash' WHEN 'Bank transfer' THEN 'bank' ELSE 'clearing' END WHEN e.paid_on<(SELECT c.month||'-01' FROM challans c WHERE c.school_id=e.school_id AND c.id=e.challan_id) THEN 'advances' ELSE 'receivable' END,CASE WHEN amount>0 THEN CASE WHEN e.paid_on<(SELECT c.month||'-01' FROM challans c WHERE c.school_id=e.school_id AND c.id=e.challan_id) THEN 'advances' ELSE 'receivable' END ELSE CASE method WHEN 'Cash' THEN 'cash' WHEN 'Bank transfer' THEN 'bank' ELSE 'clearing' END END,ABS(e.amount),e.payment_id,e.reversal_no,e.reference,e.collected_by,e.created_at,CASE WHEN e.event_kind='Reversal' THEN (SELECT p.receipt_no FROM payments p WHERE p.school_id=e.school_id AND p.id=e.payment_id) ELSE NULL END FROM finance_receipt_events e
 UNION ALL
 SELECT 'voucher:'||v.id,v.school_id,v.posted_on,'Voucher',v.voucher_no,v.description,v.debit_account,v.credit_account,v.amount,v.id,r.reversal_no,v.reference,v.created_by,v.created_at,NULL FROM finance_vouchers v LEFT JOIN finance_voucher_reversals r ON r.school_id=v.school_id AND r.voucher_id=v.id
 UNION ALL
 SELECT 'voucher-reversal:'||r.id,r.school_id,r.reversed_on,'Voucher reversal',r.reversal_no,r.reason,v.credit_account,v.debit_account,v.amount,v.id,NULL,v.reference,r.reversed_by,r.created_at,v.voucher_no FROM finance_voucher_reversals r JOIN finance_vouchers v ON v.school_id=r.school_id AND v.id=r.voucher_id;

-- D1 allows five parts in one UNION, so the new event joins one level higher.
DROP VIEW finance_journal;

CREATE VIEW finance_journal AS SELECT * FROM finance_core_journal UNION ALL SELECT * FROM finance_operational_journal
 UNION ALL SELECT 'prepaid:'||id,school_id,applied_on,'Early payment applied',receipt_no,'Fee paid before its billing month','advances','receivable',amount,id,NULL,'',NULL,created_at,number FROM finance_prepaid_receipts WHERE applies=1;

DROP VIEW finance_source_receivable_manifest;

CREATE VIEW finance_source_receivable_manifest AS
 SELECT school_id,month||'-01' AS posted_on,'bill:'||id AS event_id,gross AS amount,gross AS fee_billed,0 AS fee_settled FROM challans WHERE gross>0
 UNION ALL SELECT school_id,month||'-01','discount:'||id,concession,-concession,0 FROM challans WHERE concession>0
 UNION ALL SELECT p.school_id,p.paid_on,'receipt:'||p.id,p.amount,0,CASE WHEN p.paid_on<(SELECT c.month||'-01' FROM challans c WHERE c.school_id=p.school_id AND c.id=p.challan_id) THEN 0 ELSE p.amount END FROM payments p
 UNION ALL SELECT r.school_id,r.reversed_on,'receipt:'||r.id,p.amount,0,CASE WHEN r.reversed_on<(SELECT c.month||'-01' FROM challans c WHERE c.school_id=p.school_id AND c.id=p.challan_id) THEN 0 ELSE -p.amount END FROM finance_payment_reversals r JOIN payments p ON p.school_id=r.school_id AND p.id=r.payment_id
 UNION ALL SELECT school_id,applied_on,'prepaid:'||id,amount,0,amount FROM finance_prepaid_receipts WHERE applies=1;

DROP TRIGGER finance_close_source_integrity;

CREATE TRIGGER finance_close_source_integrity BEFORE INSERT ON finance_period_closures
 WHEN EXISTS(
 WITH source_entries AS MATERIALIZED (
  SELECT event_id,posted_on,amount,fee_billed,fee_settled FROM finance_source_manifest WHERE school_id=NEW.school_id AND posted_on<=NEW.closed_through||'-31'
 ), journal_entries AS MATERIALIZED (
  SELECT event_id,posted_on,amount,debit_account,credit_account FROM finance_journal WHERE school_id=NEW.school_id AND posted_on<=NEW.closed_through||'-31'
 ), source AS (
  SELECT COUNT(*) n,COALESCE(SUM(amount),0) volume,COALESCE(SUM(fee_billed-fee_settled),0) receivable
  FROM source_entries
 ), ledger AS (
  SELECT COUNT(*) n,COALESCE(SUM(amount),0) volume,COUNT(DISTINCT event_id) distinct_n,
   COALESCE(SUM(CASE WHEN debit_account='receivable' THEN amount WHEN credit_account='receivable' THEN -amount ELSE 0 END),0) receivable,
   COALESCE(SUM(CASE WHEN credit_account='trade-payable' THEN amount WHEN debit_account='trade-payable' THEN -amount ELSE 0 END),0) supplier,
   COALESCE(SUM(CASE WHEN credit_account='salary-payable' THEN amount WHEN debit_account='salary-payable' THEN -amount ELSE 0 END),0) salary,
   COALESCE(SUM(CASE WHEN credit_account='advances' THEN amount WHEN debit_account='advances' THEN -amount ELSE 0 END),0) advances,
   COALESCE(SUM(CASE WHEN amount<=0 OR debit_account IS NULL OR credit_account IS NULL OR debit_account=credit_account
    OR debit_account NOT IN('cash','bank','clearing','receivable','other-assets','equipment','payables','trade-payable','salary-payable','advances','equity','fee-income','concessions','other-income','salary','rent','utilities','supplies','maintenance','other-expense')
    OR credit_account NOT IN('cash','bank','clearing','receivable','other-assets','equipment','payables','trade-payable','salary-payable','advances','equity','fee-income','concessions','other-income','salary','rent','utilities','supplies','maintenance','other-expense') THEN 1 ELSE 0 END),0) invalid
  FROM journal_entries
 ), obligations AS (
  SELECT
   COALESCE(SUM(CASE WHEN o.kind='supplier_bill' OR (o.kind='obligation_debit' AND root.kind='supplier_bill') THEN o.amount WHEN o.kind IN('obligation_pay','obligation_credit') AND root.kind='supplier_bill' THEN -o.amount ELSE 0 END),0) supplier,
   COALESCE(SUM(CASE WHEN o.kind='salary_accrue' OR (o.kind='obligation_debit' AND root.kind='salary_accrue') THEN o.amount WHEN o.kind IN('obligation_pay','obligation_credit') AND root.kind='salary_accrue' THEN -o.amount ELSE 0 END),0) salary,
   COALESCE(SUM(CASE WHEN o.kind='advance_receive' THEN o.amount WHEN o.kind IN('advance_apply','advance_refund') THEN -o.amount ELSE 0 END),0)
    +COALESCE((SELECT SUM(CASE WHEN p.paid_on<=NEW.closed_through||'-31' THEN p.amount ELSE 0 END-CASE WHEN p.applies=1 AND p.applied_on<=NEW.closed_through||'-31' THEN p.amount ELSE 0 END-CASE WHEN p.applies=0 AND p.reversed_on<=NEW.closed_through||'-31' THEN p.amount ELSE 0 END) FROM finance_prepaid_receipts p WHERE p.school_id=NEW.school_id),0) advances
  FROM finance_operations o LEFT JOIN finance_operations root ON root.school_id=o.school_id AND root.id=o.target_id WHERE o.school_id=NEW.school_id AND o.posted_on<=NEW.closed_through||'-31'
 ) SELECT 1 FROM source s CROSS JOIN ledger l CROSS JOIN obligations o
 WHERE s.n<>l.n OR s.volume<>l.volume OR s.receivable<>l.receivable OR l.n<>l.distinct_n OR l.invalid<>0
 OR o.supplier<>l.supplier OR o.salary<>l.salary OR o.advances<>l.advances
 OR EXISTS(SELECT 1 FROM source_entries s2 WHERE NOT EXISTS(SELECT 1 FROM journal_entries j2 WHERE j2.event_id=s2.event_id AND j2.posted_on=s2.posted_on AND j2.amount=s2.amount))
 )
 BEGIN SELECT RAISE(ABORT,'constraint failed: source ledger integrity mismatch'); END;
