-- Salary advances. Money given early is an ordinary approved expense; this table says whose it was,
-- so the salary list can take it back a little each month.
CREATE TABLE staff_advances(
 request_id TEXT PRIMARY KEY,school_id TEXT NOT NULL,staff_id TEXT NOT NULL,amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount>0),
 created_by TEXT NOT NULL,created_at TEXT NOT NULL,
 FOREIGN KEY(school_id,request_id) REFERENCES finance_approval_requests(school_id,id),FOREIGN KEY(school_id,created_by) REFERENCES users(school_id,id)
);

CREATE INDEX staff_advances_staff ON staff_advances(school_id,staff_id);

CREATE TRIGGER staff_advances_match BEFORE INSERT ON staff_advances
 WHEN NOT EXISTS(SELECT 1 FROM finance_approval_requests r JOIN staff_profiles f ON f.school_id=r.school_id AND f.id=NEW.staff_id WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id AND r.kind='voucher'
  AND json_extract(r.payload,'$.debit_account')='salary' AND json_extract(r.payload,'$.credit_account') IN('cash','bank') AND json_extract(r.payload,'$.amount')=NEW.amount)
 BEGIN SELECT RAISE(ABORT,'constraint failed: advance does not match its request'); END;

CREATE TRIGGER staff_advances_no_update BEFORE UPDATE ON staff_advances BEGIN SELECT RAISE(ABORT,'constraint failed: immutable salary record'); END;

CREATE TRIGGER staff_advances_no_delete BEFORE DELETE ON staff_advances BEGIN SELECT RAISE(ABORT,'constraint failed: immutable salary record'); END;

-- The part of a deduction that pays back an advance. NULL in the working notes means "use the usual amount".
ALTER TABLE salary_lines ADD COLUMN advance INTEGER NOT NULL DEFAULT 0 CHECK(advance>=0 AND advance<=deduction);

ALTER TABLE salary_changes ADD COLUMN advance INTEGER CHECK(advance IS NULL OR (typeof(advance)='integer' AND advance BETWEEN 0 AND 10000000));

CREATE VIEW staff_advance_balances AS
 SELECT g.school_id,g.staff_id,g.given,COALESCE(c.returned,0) AS returned,MAX(0,g.given-COALESCE(c.returned,0)) AS balance FROM
 (SELECT a.school_id,a.staff_id,SUM(a.amount) AS given FROM staff_advances a JOIN finance_approval_decisions d ON d.school_id=a.school_id AND d.request_id=a.request_id AND d.decision='approved'
  WHERE NOT EXISTS(SELECT 1 FROM finance_vouchers v JOIN finance_voucher_reversals r ON r.school_id=v.school_id AND r.voucher_id=v.id WHERE v.school_id=a.school_id AND v.id=a.request_id) GROUP BY a.school_id,a.staff_id) g
 LEFT JOIN (SELECT l.school_id,l.staff_id,SUM(l.advance) AS returned FROM salary_lines l JOIN salary_sheet_status s ON s.id=l.sheet_id AND s.status IN('pending','approved') GROUP BY l.school_id,l.staff_id) c ON c.school_id=g.school_id AND c.staff_id=g.staff_id;

CREATE TRIGGER salary_line_advance BEFORE INSERT ON salary_lines WHEN NEW.advance>0
 AND NEW.advance>COALESCE((SELECT b.balance FROM staff_advance_balances b WHERE b.school_id=NEW.school_id AND b.staff_id=NEW.staff_id),0)
 BEGIN SELECT RAISE(ABORT,'constraint failed: more than the advance that is left'); END;
