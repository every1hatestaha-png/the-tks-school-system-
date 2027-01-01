-- One administrator per school, and no student or parent sign-in.
-- A school listed here with single_admin=1 lets its administrator decide requests they made themselves.
-- Requests from accountants and teachers still wait for the administrator. Every decision is still recorded with its author.
-- Schools that are not listed keep the two-person rule.
CREATE TABLE approval_policy(
 school_id TEXT PRIMARY KEY REFERENCES schools(id),
 single_admin INTEGER NOT NULL CHECK(single_admin IN(0,1)),
 family_login INTEGER NOT NULL CHECK(family_login IN(0,1))
);

INSERT INTO approval_policy SELECT id,1,0 FROM schools;

-- A second active administrator cannot be added or switched on. Existing ones keep working until they are disabled.
CREATE TRIGGER approval_policy_one_admin_insert BEFORE INSERT ON users WHEN NEW.role='admin' AND NEW.active=1
 AND EXISTS(SELECT 1 FROM approval_policy p WHERE p.school_id=NEW.school_id AND p.single_admin=1)
 AND EXISTS(SELECT 1 FROM users u WHERE u.school_id=NEW.school_id AND u.role='admin' AND u.active=1)
 BEGIN SELECT RAISE(ABORT,'constraint failed: this school has one administrator'); END;

CREATE TRIGGER approval_policy_one_admin_enable BEFORE UPDATE OF role,active ON users WHEN NEW.role='admin' AND NEW.active=1 AND (OLD.active=0 OR OLD.role<>'admin')
 AND EXISTS(SELECT 1 FROM approval_policy p WHERE p.school_id=NEW.school_id AND p.single_admin=1)
 AND EXISTS(SELECT 1 FROM users u WHERE u.school_id=NEW.school_id AND u.role='admin' AND u.active=1 AND u.id<>NEW.id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: this school has one administrator'); END;

-- The school can never be left without an active administrator.
CREATE TRIGGER approval_policy_last_admin BEFORE UPDATE OF role,active ON users WHEN OLD.role='admin' AND OLD.active=1 AND (NEW.role<>'admin' OR NEW.active=0)
 AND NOT EXISTS(SELECT 1 FROM users u WHERE u.school_id=OLD.school_id AND u.role='admin' AND u.active=1 AND u.id<>OLD.id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: the school needs one active administrator'); END;

DROP VIEW control_reviewers;

CREATE VIEW control_reviewers AS
 SELECT r.id AS request_id,r.school_id,u.id AS user_id FROM control_requests r JOIN users u ON u.school_id=r.school_id AND u.active=1 AND (u.id<>r.created_by OR (u.role='admin' AND EXISTS(SELECT 1 FROM approval_policy p WHERE p.school_id=r.school_id AND p.single_admin=1))) AND u.id<>r.target_id
 WHERE u.role='admin' OR (u.role='accountant' AND r.kind LIKE 'account_%' AND NOT EXISTS(
  SELECT 1 FROM users a WHERE a.school_id=r.school_id AND a.role='admin' AND a.active=1 AND a.id<>r.created_by AND a.id<>r.target_id
   AND EXISTS(SELECT 1 FROM mfa_factors f WHERE f.user_id=a.id AND f.confirmed_at IS NOT NULL)
   AND NOT EXISTS(SELECT 1 FROM account_onboarding o WHERE o.school_id=a.school_id AND o.user_id=a.id AND o.requires_change=1)));

DROP TRIGGER finance_decision_authorize;

CREATE TRIGGER finance_decision_authorize BEFORE INSERT ON finance_approval_decisions
 WHEN NOT EXISTS(SELECT 1 FROM finance_approval_requests r JOIN users maker ON maker.school_id=r.school_id AND maker.id=r.created_by JOIN users checker ON checker.school_id=r.school_id AND checker.id=NEW.decided_by
 WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id AND (r.created_by<>NEW.decided_by OR EXISTS(SELECT 1 FROM approval_policy p WHERE p.school_id=NEW.school_id AND p.single_admin=1)) AND checker.active=1 AND checker.role='admin' AND (NEW.decision='rejected' OR (maker.active=1 AND maker.role IN('admin','accountant'))))
 BEGIN SELECT RAISE(ABORT,'constraint failed: independent active administrator required'); END;

DROP TRIGGER hr_leave_decision_guard;

CREATE TRIGGER hr_leave_decision_guard BEFORE INSERT ON hr_leave_decisions BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM hr_leave_status r JOIN users u ON u.school_id=r.school_id AND u.id=NEW.actor_id JOIN staff_profiles p ON p.school_id=r.school_id AND p.id=r.staff_id
 WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id AND r.status='pending' AND (r.created_by<>u.id OR EXISTS(SELECT 1 FROM approval_policy p WHERE p.school_id=NEW.school_id AND p.single_admin=1)) AND u.active=1 AND u.role='admin' AND
 (NEW.decision='rejected' OR (p.status='active' AND r.start_on>=date('now','+5 hours') AND NOT EXISTS(SELECT 1 FROM hr_attendance_current e WHERE e.school_id=r.school_id AND e.staff_id=r.staff_id AND e.day BETWEEN r.start_on AND r.end_on))))
 THEN RAISE(ABORT,'constraint failed: independent leave review or eligible dates required') END;
 END;

DROP TRIGGER inv_decision_guard;

CREATE TRIGGER inv_decision_guard BEFORE INSERT ON inv_decisions BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM inv_request_status r JOIN users u ON u.school_id=r.school_id AND u.id=NEW.actor_id WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id AND r.status='pending' AND u.active=1 AND ((NEW.decision='approved' AND u.role='admin' AND (u.id<>r.created_by OR EXISTS(SELECT 1 FROM approval_policy p WHERE p.school_id=NEW.school_id AND p.single_admin=1))) OR (NEW.decision='rejected' AND u.role='admin') OR (NEW.decision='withdrawn' AND u.id=r.created_by))) THEN RAISE(ABORT,'constraint failed: inventory decision requires independent administrator approval') END;
 SELECT CASE WHEN NEW.decision='approved' AND NOT EXISTS(SELECT 1 FROM inv_valid_requests v WHERE v.school_id=NEW.school_id AND v.id=NEW.request_id) THEN RAISE(ABORT,'constraint failed: inventory request is stale, invalid or exceeds available quantity or invoice allocation') END;
 END;

DROP TRIGGER fee_plan_decision_guard;

CREATE TRIGGER fee_plan_decision_guard BEFORE INSERT ON fee_plan_decisions BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM fee_plan_subjects s WHERE s.school_id=NEW.school_id AND s.id=NEW.subject_id AND s.status='pending')
  THEN RAISE(ABORT,'constraint failed: control request is already decided') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM fee_plan_subjects s JOIN users u ON u.school_id=s.school_id AND u.id=NEW.decided_by AND u.active=1 JOIN users m ON m.school_id=s.school_id AND m.id=s.created_by
  WHERE s.school_id=NEW.school_id AND s.id=NEW.subject_id AND ((NEW.decision='withdrawn' AND u.id=s.created_by)
  OR (NEW.decision<>'withdrawn' AND u.role='admin' AND (u.id<>s.created_by OR EXISTS(SELECT 1 FROM approval_policy p WHERE p.school_id=NEW.school_id AND p.single_admin=1)) AND (NEW.decision='rejected' OR (m.active=1 AND m.role IN('admin','accountant'))))))
  THEN RAISE(ABORT,'constraint failed: fee plan needs a second person') END;
 SELECT CASE WHEN NEW.decision='approved' AND EXISTS(SELECT 1 FROM fee_plans p WHERE p.id=NEW.subject_id AND p.audience<>'school' AND NOT EXISTS(SELECT 1 FROM fee_plan_targets t WHERE t.school_id=p.school_id AND t.plan_id=p.id))
  THEN RAISE(ABORT,'constraint failed: fee plan target is not valid') END;
 END;

DROP TRIGGER finance_cash_decision_guard;

CREATE TRIGGER finance_cash_decision_guard BEFORE INSERT ON finance_cash_decisions WHEN
 NOT EXISTS(SELECT 1 FROM finance_cash_counts c JOIN users u ON u.school_id=c.school_id AND u.id=NEW.decided_by WHERE c.school_id=NEW.school_id AND c.id=NEW.count_id AND u.active=1 AND u.role='admin' AND (c.counted_by<>NEW.decided_by OR EXISTS(SELECT 1 FROM approval_policy p WHERE p.school_id=NEW.school_id AND p.single_admin=1))
  AND ((NEW.decision='confirmed' AND c.counted=c.expected) OR length(trim(NEW.reason))>=3))
 BEGIN SELECT RAISE(ABORT,'constraint failed: a second person must check the cash'); END;

DROP TRIGGER institution_decision_guard;

CREATE TRIGGER institution_decision_guard BEFORE INSERT ON institution_config_decisions
 WHEN NOT EXISTS(SELECT 1 FROM institution_config_status v JOIN users reviewer ON reviewer.school_id=v.school_id AND reviewer.id=NEW.actor_id
 JOIN users maker ON maker.school_id=v.school_id AND maker.id=v.created_by JOIN schools s ON s.id=v.school_id
 WHERE v.school_id=NEW.school_id AND v.id=NEW.version_id AND v.status='pending'
 AND reviewer.active=1 AND reviewer.role='admin'
 AND ((NEW.decision='withdrawn' AND v.created_by=NEW.actor_id)
 OR (NEW.decision='rejected' AND (v.created_by<>NEW.actor_id OR EXISTS(SELECT 1 FROM approval_policy p WHERE p.school_id=NEW.school_id AND p.single_admin=1)))
 OR (NEW.decision='approved' AND (v.created_by<>NEW.actor_id OR EXISTS(SELECT 1 FROM approval_policy p WHERE p.school_id=NEW.school_id AND p.single_admin=1)) AND maker.active=1 AND maker.role='admin' AND v.school_session=s.session)))
 BEGIN SELECT RAISE(ABORT,'constraint failed: independent institutional review or current session required'); END;

DROP TRIGGER academic_decision_guard;

CREATE TRIGGER academic_decision_guard BEFORE INSERT ON academic_decisions BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM academic_request_status r WHERE r.id=NEW.request_id AND r.school_id=NEW.school_id AND r.status='pending')
  THEN RAISE(ABORT,'constraint failed: academic request is already decided') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM academic_requests r JOIN users u ON u.school_id=r.school_id AND u.id=NEW.decided_by AND u.active=1 WHERE r.id=NEW.request_id
  AND ((NEW.decision='withdrawn' AND u.id=r.created_by) OR (NEW.decision<>'withdrawn' AND u.role='admin' AND (u.id<>r.created_by OR EXISTS(SELECT 1 FROM approval_policy p WHERE p.school_id=NEW.school_id AND p.single_admin=1)))))
  THEN RAISE(ABORT,'constraint failed: academic request needs a second person') END;
 SELECT CASE WHEN NEW.decision='approved' AND NOT EXISTS(SELECT 1 FROM approval_policy p WHERE p.school_id=NEW.school_id AND p.single_admin=1) AND EXISTS(SELECT 1 FROM academic_requests r JOIN audit a ON a.school_id=r.school_id AND a.entity_id=r.exam_id AND a.event='exam.marks_saved' AND a.actor_id=NEW.decided_by WHERE r.id=NEW.request_id AND r.kind='result')
  THEN RAISE(ABORT,'constraint failed: reviewer entered these marks') END;
 SELECT CASE WHEN NEW.decision='approved' AND (
  EXISTS(SELECT 1 FROM academic_requests r WHERE r.id=NEW.request_id AND r.kind='mark' AND r.old_value IS NOT (SELECT m.obtained FROM marks_current m WHERE m.school_id=r.school_id AND m.subject_id=r.subject_id AND m.student_id=r.student_id))
  OR EXISTS(SELECT 1 FROM academic_attendance_items i WHERE i.request_id=NEW.request_id AND i.old_status IS NOT (SELECT a.status FROM attendance a WHERE a.school_id=i.school_id AND a.student_id=i.student_id AND a.day=i.day))
  OR EXISTS(SELECT 1 FROM academic_requests r WHERE r.id=NEW.request_id AND r.kind='attendance' AND NOT EXISTS(SELECT 1 FROM academic_attendance_items i WHERE i.request_id=r.id)))
  THEN RAISE(ABORT,'constraint failed: academic record changed') END;
 END;
