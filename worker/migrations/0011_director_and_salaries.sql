-- The director: one person who sees everything and decides everything that changes money.
-- The administrator keeps doing the daily work, and cannot approve it or touch the director's account.
-- A school without a row here keeps the rules it had before.
CREATE TABLE school_director(
 school_id TEXT PRIMARY KEY REFERENCES schools(id),
 user_id TEXT NOT NULL,
 FOREIGN KEY(school_id,user_id) REFERENCES users(school_id,id)
);

CREATE TRIGGER school_director_guard BEFORE INSERT ON school_director
 WHEN NOT EXISTS(SELECT 1 FROM users u WHERE u.school_id=NEW.school_id AND u.id=NEW.user_id AND u.role='admin' AND u.active=1)
 BEGIN SELECT RAISE(ABORT,'constraint failed: the director needs an active administrator account'); END;

CREATE TRIGGER school_director_no_update BEFORE UPDATE ON school_director BEGIN SELECT RAISE(ABORT,'constraint failed: the director cannot be changed here'); END;

CREATE TRIGGER school_director_no_delete BEFORE DELETE ON school_director BEGIN SELECT RAISE(ABORT,'constraint failed: the director cannot be changed here'); END;

-- Staging only: the second administrator account becomes the director.
INSERT INTO school_director SELECT u.school_id,u.id FROM users u JOIN schools s ON s.id=u.school_id AND s.demo=1
 WHERE u.school_id='demo-tks' AND u.role='admin' AND u.active=1 AND u.id<>'u-admin' ORDER BY u.id LIMIT 1;

UPDATE users SET name='Demo director' WHERE id IN(SELECT user_id FROM school_director WHERE school_id='demo-tks');

-- One administrator beside the director. The director's own account does not count, and cannot be switched off.
DROP TRIGGER approval_policy_one_admin_insert;

CREATE TRIGGER approval_policy_one_admin_insert BEFORE INSERT ON users WHEN NEW.role='admin' AND NEW.active=1
 AND EXISTS(SELECT 1 FROM approval_policy p WHERE p.school_id=NEW.school_id AND p.single_admin=1)
 AND EXISTS(SELECT 1 FROM users u WHERE u.school_id=NEW.school_id AND u.role='admin' AND u.active=1 AND NOT EXISTS(SELECT 1 FROM school_director d WHERE d.user_id=u.id))
 BEGIN SELECT RAISE(ABORT,'constraint failed: this school has one administrator'); END;

DROP TRIGGER approval_policy_one_admin_enable;

CREATE TRIGGER approval_policy_one_admin_enable BEFORE UPDATE OF role,active ON users WHEN NEW.role='admin' AND NEW.active=1 AND (OLD.active=0 OR OLD.role<>'admin')
 AND EXISTS(SELECT 1 FROM approval_policy p WHERE p.school_id=NEW.school_id AND p.single_admin=1)
 AND EXISTS(SELECT 1 FROM users u WHERE u.school_id=NEW.school_id AND u.role='admin' AND u.active=1 AND u.id<>NEW.id AND NOT EXISTS(SELECT 1 FROM school_director d WHERE d.user_id=u.id))
 BEGIN SELECT RAISE(ABORT,'constraint failed: this school has one administrator'); END;

CREATE TRIGGER school_director_stays_active BEFORE UPDATE OF role,active ON users WHEN (NEW.role<>OLD.role OR NEW.active<>OLD.active)
 AND EXISTS(SELECT 1 FROM school_director d WHERE d.user_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: the director account is protected'); END;

CREATE TRIGGER school_director_account_request BEFORE INSERT ON control_requests WHEN NEW.kind LIKE 'account_%'
 AND EXISTS(SELECT 1 FROM school_director d WHERE d.user_id=NEW.target_id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: the director account is protected'); END;

-- Money: only the director decides. The person who asked may still take a request back.
CREATE TRIGGER school_director_finance BEFORE INSERT ON finance_approval_decisions
 WHEN EXISTS(SELECT 1 FROM school_director d WHERE d.school_id=NEW.school_id AND d.user_id<>NEW.decided_by)
 AND NOT(NEW.decision='rejected' AND EXISTS(SELECT 1 FROM finance_approval_requests r WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id AND r.created_by=NEW.decided_by))
 BEGIN SELECT RAISE(ABORT,'constraint failed: the director must decide this'); END;

CREATE TRIGGER school_director_fee_plan BEFORE INSERT ON fee_plan_decisions WHEN NEW.decision<>'withdrawn'
 AND EXISTS(SELECT 1 FROM school_director d WHERE d.school_id=NEW.school_id AND d.user_id<>NEW.decided_by)
 BEGIN SELECT RAISE(ABORT,'constraint failed: the director must decide this'); END;

CREATE TRIGGER school_director_cash BEFORE INSERT ON finance_cash_decisions WHEN NEW.decision='confirmed'
 AND EXISTS(SELECT 1 FROM school_director d WHERE d.school_id=NEW.school_id AND d.user_id<>NEW.decided_by)
 AND EXISTS(SELECT 1 FROM finance_cash_counts c WHERE c.school_id=NEW.school_id AND c.id=NEW.count_id AND c.counted<>c.expected)
 BEGIN SELECT RAISE(ABORT,'constraint failed: the director must decide this'); END;

-- Discounts, monthly fees and logins that handle money follow the same rule through this view.
DROP VIEW control_reviewers;

CREATE VIEW control_reviewers AS
 SELECT r.id AS request_id,r.school_id,u.id AS user_id FROM control_requests r JOIN users u ON u.school_id=r.school_id AND u.active=1
  AND NOT EXISTS(SELECT 1 FROM school_director d WHERE d.school_id=r.school_id AND d.user_id<>u.id)
  AND (u.id<>r.created_by OR (u.role='admin' AND EXISTS(SELECT 1 FROM approval_policy p WHERE p.school_id=r.school_id AND p.single_admin=1))) AND u.id<>r.target_id
 WHERE u.role='admin' OR (u.role='accountant' AND r.kind LIKE 'account_%' AND NOT EXISTS(
  SELECT 1 FROM users a WHERE a.school_id=r.school_id AND a.role='admin' AND a.active=1 AND a.id<>r.created_by AND a.id<>r.target_id
   AND EXISTS(SELECT 1 FROM mfa_factors f WHERE f.user_id=a.id AND f.confirmed_at IS NOT NULL)
   AND NOT EXISTS(SELECT 1 FROM account_onboarding o WHERE o.school_id=a.school_id AND o.user_id=a.id AND o.requires_change=1)));

-- Salaries. The first two tables are working notes for the office; nothing is owed or paid until a list is approved.
CREATE TABLE salary_rates(
 school_id TEXT NOT NULL,staff_id TEXT NOT NULL,amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount BETWEEN 1 AND 10000000),
 updated_by TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(school_id,staff_id),
 FOREIGN KEY(school_id,updated_by) REFERENCES users(school_id,id)
);

CREATE TABLE salary_changes(
 school_id TEXT NOT NULL,staff_id TEXT NOT NULL,month TEXT NOT NULL CHECK(month GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]'),
 absent_days INTEGER NOT NULL CHECK(typeof(absent_days)='integer' AND absent_days BETWEEN 0 AND 31),
 deduction INTEGER NOT NULL CHECK(typeof(deduction)='integer' AND deduction BETWEEN 0 AND 10000000),
 extra INTEGER NOT NULL CHECK(typeof(extra)='integer' AND extra BETWEEN 0 AND 10000000),
 note TEXT NOT NULL CHECK(length(note)<=200),updated_by TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(school_id,staff_id,month),
 FOREIGN KEY(school_id,updated_by) REFERENCES users(school_id,id)
);

CREATE TABLE salary_sheets(
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL,month TEXT NOT NULL CHECK(month GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]'),
 created_by TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(school_id,id),FOREIGN KEY(school_id,created_by) REFERENCES users(school_id,id)
);

CREATE INDEX salary_sheets_month ON salary_sheets(school_id,month);

CREATE TABLE salary_lines(
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL,sheet_id TEXT NOT NULL,staff_id TEXT NOT NULL,name TEXT NOT NULL,designation TEXT NOT NULL,
 basic INTEGER NOT NULL CHECK(basic>0),absent_days INTEGER NOT NULL CHECK(absent_days>=0),deduction INTEGER NOT NULL CHECK(deduction>=0),extra INTEGER NOT NULL CHECK(extra>=0),
 net INTEGER NOT NULL CHECK(net>0 AND net=basic-deduction+extra),note TEXT NOT NULL,UNIQUE(sheet_id,staff_id),
 FOREIGN KEY(school_id,sheet_id) REFERENCES salary_sheets(school_id,id)
);

CREATE TABLE salary_decisions(
 sheet_id TEXT PRIMARY KEY,school_id TEXT NOT NULL,decision TEXT NOT NULL CHECK(decision IN('approved','rejected','withdrawn')),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),decided_by TEXT NOT NULL,decided_at TEXT NOT NULL,
 FOREIGN KEY(school_id,sheet_id) REFERENCES salary_sheets(school_id,id),FOREIGN KEY(school_id,decided_by) REFERENCES users(school_id,id)
);

CREATE VIEW salary_sheet_status AS
 SELECT s.*,COALESCE(d.decision,'pending') AS status,d.reason,d.decided_by,d.decided_at FROM salary_sheets s LEFT JOIN salary_decisions d ON d.sheet_id=s.id;

CREATE TRIGGER salary_sheet_author BEFORE INSERT ON salary_sheets
 WHEN NOT EXISTS(SELECT 1 FROM users u WHERE u.school_id=NEW.school_id AND u.id=NEW.created_by AND u.active=1 AND u.role IN('admin','accountant'))
 BEGIN SELECT RAISE(ABORT,'constraint failed: salary access changed'); END;

-- Nobody can be on two lists for one month, and a list cannot grow after it was decided.
CREATE TRIGGER salary_line_guard BEFORE INSERT ON salary_lines BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM salary_sheet_status s WHERE s.school_id=NEW.school_id AND s.id=NEW.sheet_id AND s.status='pending')
  THEN RAISE(ABORT,'constraint failed: salary list is closed') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM salary_lines l JOIN salary_sheet_status s ON s.id=l.sheet_id JOIN salary_sheets n ON n.id=NEW.sheet_id WHERE l.school_id=NEW.school_id AND l.staff_id=NEW.staff_id AND s.month=n.month AND s.id<>n.id AND s.status IN('pending','approved'))
  OR EXISTS(SELECT 1 FROM finance_operations o JOIN salary_sheets n ON n.id=NEW.sheet_id WHERE o.school_id=NEW.school_id AND o.kind='salary_accrue' AND o.target_id=NEW.staff_id AND o.period=n.month)
  THEN RAISE(ABORT,'constraint failed: salary already on a list') END;
 END;

CREATE TRIGGER salary_decision_guard BEFORE INSERT ON salary_decisions
 WHEN NOT EXISTS(SELECT 1 FROM salary_sheet_status s JOIN users u ON u.school_id=s.school_id AND u.id=NEW.decided_by AND u.active=1
  WHERE s.school_id=NEW.school_id AND s.id=NEW.sheet_id AND s.status='pending' AND ((NEW.decision='withdrawn' AND u.id=s.created_by)
   OR (NEW.decision<>'withdrawn' AND u.role='admin' AND NOT EXISTS(SELECT 1 FROM school_director d WHERE d.school_id=s.school_id AND d.user_id<>u.id)
    AND (u.id<>s.created_by OR EXISTS(SELECT 1 FROM approval_policy p WHERE p.school_id=s.school_id AND p.single_admin=1)))))
 BEGIN SELECT RAISE(ABORT,'constraint failed: the director must decide this'); END;

CREATE TRIGGER salary_sheets_no_update BEFORE UPDATE ON salary_sheets BEGIN SELECT RAISE(ABORT,'constraint failed: immutable salary record'); END;

CREATE TRIGGER salary_sheets_no_delete BEFORE DELETE ON salary_sheets BEGIN SELECT RAISE(ABORT,'constraint failed: immutable salary record'); END;

CREATE TRIGGER salary_lines_no_update BEFORE UPDATE ON salary_lines BEGIN SELECT RAISE(ABORT,'constraint failed: immutable salary record'); END;

CREATE TRIGGER salary_lines_no_delete BEFORE DELETE ON salary_lines BEGIN SELECT RAISE(ABORT,'constraint failed: immutable salary record'); END;

CREATE TRIGGER salary_decisions_no_update BEFORE UPDATE ON salary_decisions BEGIN SELECT RAISE(ABORT,'constraint failed: immutable salary record'); END;

CREATE TRIGGER salary_decisions_no_delete BEFORE DELETE ON salary_decisions BEGIN SELECT RAISE(ABORT,'constraint failed: immutable salary record'); END;
