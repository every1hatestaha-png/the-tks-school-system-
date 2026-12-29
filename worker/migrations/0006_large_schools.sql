-- Phase 7: large schools. Whole-school promotion, notices to every family, and fast finance reports.
-- Forward only. No student, notice or posting is changed by this file.

-- Promotion items are written first, then this seal checks the whole plan against the live records.
CREATE TABLE admin_batch_seals(
 school_id TEXT NOT NULL,run_id TEXT NOT NULL,PRIMARY KEY(school_id,run_id),FOREIGN KEY(school_id,run_id) REFERENCES admin_batch_runs(school_id,id)
);

CREATE TRIGGER admin_batch_seal_guard BEFORE INSERT ON admin_batch_seals BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM admin_batch_runs r JOIN schools s ON s.id=r.school_id AND s.session=r.from_session WHERE r.school_id=NEW.school_id AND r.id=NEW.run_id AND r.kind IN('promotion','rollover')
  AND r.item_count=(SELECT COUNT(*) FROM admin_batch_items i WHERE i.school_id=r.school_id AND i.run_id=r.id))
  THEN RAISE(ABORT,'constraint failed: batch plan is stale') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM admin_batch_items i JOIN admin_batch_runs r ON r.school_id=i.school_id AND r.id=i.run_id LEFT JOIN students s ON s.school_id=i.school_id AND s.id=i.student_id LEFT JOIN classes c ON c.school_id=i.school_id AND c.id=i.to_class_id
  WHERE i.school_id=NEW.school_id AND i.run_id=NEW.run_id AND (s.status IS NOT 'active' OR s.class_id IS NOT i.from_class_id OR s.roll IS NOT i.from_roll OR (i.outcome<>'graduate' AND s.concession>c.monthly_fee)
  OR EXISTS(SELECT 1 FROM attendance a WHERE a.school_id=i.school_id AND a.student_id=i.student_id AND a.day>=r.effective_on)
  OR EXISTS(SELECT 1 FROM student_lifecycle_events e WHERE e.school_id=i.school_id AND e.student_id=i.student_id AND e.effective_on>=r.effective_on)
  OR EXISTS(SELECT 1 FROM exams e JOIN exam_subjects q ON q.school_id=e.school_id AND q.exam_id=e.id JOIN marks m ON m.school_id=q.school_id AND m.subject_id=q.id AND m.student_id=i.student_id WHERE e.school_id=i.school_id AND e.date>=r.effective_on)))
  THEN RAISE(ABORT,'constraint failed: batch plan is stale') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM classes c WHERE c.school_id=NEW.school_id AND c.capacity<
  (SELECT COUNT(*) FROM students s WHERE s.school_id=c.school_id AND s.class_id=c.id AND s.status='active' AND NOT EXISTS(SELECT 1 FROM admin_batch_items i WHERE i.school_id=s.school_id AND i.run_id=NEW.run_id AND i.student_id=s.id))
  +(SELECT COUNT(*) FROM admin_batch_items i WHERE i.school_id=c.school_id AND i.run_id=NEW.run_id AND i.to_class_id=c.id AND i.outcome<>'graduate'))
  THEN RAISE(ABORT,'constraint failed: batch plan is stale') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM admin_batch_runs r WHERE r.school_id=NEW.school_id AND r.id=NEW.run_id AND r.kind='rollover' AND (
  EXISTS(SELECT 1 FROM students s WHERE s.school_id=r.school_id AND s.status='active' AND NOT EXISTS(SELECT 1 FROM admin_batch_items i WHERE i.school_id=s.school_id AND i.run_id=r.id AND i.student_id=s.id))
  OR EXISTS(SELECT 1 FROM admin_batch_runs o WHERE o.school_id=r.school_id AND o.kind='rollover' AND o.id<>r.id AND o.effective_on>=r.effective_on)))
  THEN RAISE(ABORT,'constraint failed: batch plan is stale') END;
 END;

CREATE INDEX admin_batch_items_target ON admin_batch_items(school_id,run_id,to_class_id);

CREATE INDEX admin_batch_items_student ON admin_batch_items(school_id,student_id);

-- One notice can reach up to 25,000 accounts.
DROP TRIGGER comm_decision_guard;

CREATE TRIGGER comm_decision_guard BEFORE INSERT ON comm_decisions BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM comm_message_status m JOIN users u ON u.school_id=m.school_id AND u.id=NEW.actor_id WHERE m.school_id=NEW.school_id AND m.id=NEW.message_id AND m.status='pending' AND u.active=1 AND ((NEW.decision='withdrawn' AND u.id=m.created_by) OR (NEW.decision IN('published','rejected') AND u.role='admin')))
 THEN RAISE(ABORT,'constraint failed: communication decision is not authorized') END;
 SELECT CASE WHEN NEW.decision='published' AND (NOT EXISTS(SELECT 1 FROM comm_message_valid v WHERE v.school_id=NEW.school_id AND v.id=NEW.message_id) OR
 (SELECT COUNT(*) FROM comm_eligible_recipients r WHERE r.school_id=NEW.school_id AND r.message_id=NEW.message_id) NOT BETWEEN 1 AND 25000 OR
 EXISTS(SELECT 1 FROM comm_messages m JOIN comm_message_status prior ON prior.school_id=m.school_id AND prior.kind=m.kind AND prior.source_id=m.source_id AND prior.id<>m.id WHERE m.school_id=NEW.school_id AND m.id=NEW.message_id AND m.kind<>'notice' AND prior.status='published' AND (m.kind<>'fee' OR date(prior.reviewed_at,'+5 hours')=date('now','+5 hours'))))
 THEN RAISE(ABORT,'constraint failed: source changed, duplicate alert or recipient count outside 1-25000') END;
 END;

CREATE TABLE comm_dispatch_seals_wide(
 school_id TEXT NOT NULL,message_id TEXT NOT NULL,recipient_count INTEGER NOT NULL CHECK(recipient_count BETWEEN 1 AND 25000),
 PRIMARY KEY(school_id,message_id),FOREIGN KEY(school_id,message_id) REFERENCES comm_messages(school_id,id)
);

INSERT INTO comm_dispatch_seals_wide SELECT school_id,message_id,recipient_count FROM comm_dispatch_seals;

DROP TRIGGER comm_recipient_guard;

DROP TRIGGER comm_decision_publish;

DROP TABLE comm_dispatch_seals;

ALTER TABLE comm_dispatch_seals_wide RENAME TO comm_dispatch_seals;

CREATE TRIGGER comm_dispatch_seals_no_delete BEFORE DELETE ON comm_dispatch_seals BEGIN SELECT RAISE(ABORT,'constraint failed: immutable communications record'); END;

CREATE TRIGGER comm_dispatch_seals_no_update BEFORE UPDATE ON comm_dispatch_seals BEGIN SELECT RAISE(ABORT,'constraint failed: immutable communications record'); END;

CREATE TRIGGER comm_recipient_guard BEFORE INSERT ON comm_recipients WHEN
 EXISTS(SELECT 1 FROM comm_dispatch_seals s WHERE s.school_id=NEW.school_id AND s.message_id=NEW.message_id) OR NOT EXISTS(SELECT 1 FROM comm_decisions d JOIN comm_eligible_recipients r ON r.school_id=d.school_id AND r.message_id=d.message_id WHERE d.school_id=NEW.school_id AND d.message_id=NEW.message_id AND d.decision='published' AND d.created_at=NEW.delivered_at AND r.user_id=NEW.user_id AND r.role=NEW.role AND r.student_id IS NEW.student_id AND r.class_id IS NEW.class_id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: invalid communication recipient'); END;

CREATE TRIGGER comm_decision_publish AFTER INSERT ON comm_decisions WHEN NEW.decision='published' BEGIN
 INSERT INTO comm_recipients SELECT r.school_id,r.message_id,r.user_id,r.role,r.student_id,r.class_id,NEW.created_at FROM comm_eligible_recipients r WHERE r.school_id=NEW.school_id AND r.message_id=NEW.message_id;
 INSERT INTO comm_dispatch_seals SELECT NEW.school_id,NEW.message_id,COUNT(*) FROM comm_recipients WHERE school_id=NEW.school_id AND message_id=NEW.message_id;
 END;

-- Bills are posted on the first day of their month, so finance reports look them up by that day.
CREATE INDEX challan_bill_day ON challans(school_id,month||'-01');

-- Balances at the end of a closed month. A closed month cannot change, so later reports start from here.
CREATE TABLE finance_period_snapshots(
 school_id TEXT NOT NULL REFERENCES schools(id),closed_through TEXT NOT NULL,accounts TEXT NOT NULL CHECK(json_valid(accounts)),
 events INTEGER NOT NULL,volume INTEGER NOT NULL,fee_billed INTEGER NOT NULL,fee_settled INTEGER NOT NULL,PRIMARY KEY(school_id,closed_through)
);

CREATE TRIGGER finance_period_snapshot_take AFTER INSERT ON finance_period_closures BEGIN
 INSERT INTO finance_period_snapshots SELECT NEW.school_id,NEW.closed_through,
 (SELECT json_group_object(account,net) FROM (SELECT account,SUM(n) AS net FROM (SELECT debit_account AS account,amount AS n FROM finance_journal WHERE school_id=NEW.school_id AND posted_on<=NEW.closed_through||'-31' UNION ALL SELECT credit_account,-amount FROM finance_journal WHERE school_id=NEW.school_id AND posted_on<=NEW.closed_through||'-31') GROUP BY account)),
 COUNT(*),COALESCE(SUM(m.amount),0),COALESCE(SUM(m.fee_billed),0),COALESCE(SUM(m.fee_settled),0) FROM finance_source_manifest m WHERE m.school_id=NEW.school_id AND m.posted_on<=NEW.closed_through||'-31';
 END;

INSERT INTO finance_period_snapshots SELECT c.school_id,c.closed_through,
 (SELECT json_group_object(account,net) FROM (SELECT account,SUM(n) AS net FROM (SELECT debit_account AS account,amount AS n FROM finance_journal WHERE school_id=c.school_id AND posted_on<=c.closed_through||'-31' UNION ALL SELECT credit_account,-amount FROM finance_journal WHERE school_id=c.school_id AND posted_on<=c.closed_through||'-31') GROUP BY account)),
 COUNT(*),COALESCE(SUM(m.amount),0),COALESCE(SUM(m.fee_billed),0),COALESCE(SUM(m.fee_settled),0)
 FROM finance_period_closures c LEFT JOIN finance_source_manifest m ON m.school_id=c.school_id AND m.posted_on<=c.closed_through||'-31' GROUP BY c.school_id,c.closed_through;

CREATE TRIGGER admin_batch_seals_no_update BEFORE UPDATE ON admin_batch_seals BEGIN SELECT RAISE(ABORT,'constraint failed: admin batch seals are immutable'); END;

CREATE TRIGGER admin_batch_seals_no_delete BEFORE DELETE ON admin_batch_seals BEGIN SELECT RAISE(ABORT,'constraint failed: admin batch seals are immutable'); END;

CREATE TRIGGER finance_period_snapshots_no_update BEFORE UPDATE ON finance_period_snapshots BEGIN SELECT RAISE(ABORT,'constraint failed: finance period snapshots are immutable'); END;

CREATE TRIGGER finance_period_snapshots_no_delete BEFORE DELETE ON finance_period_snapshots BEGIN SELECT RAISE(ABORT,'constraint failed: finance period snapshots are immutable'); END;
