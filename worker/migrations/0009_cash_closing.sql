-- Daily cash closing. One person counts the cash, the ledger says what should be there, and another person confirms.
CREATE VIEW finance_cash_book AS SELECT school_id,event_id,posted_on,kind,document_no,actor_id,
 CASE WHEN debit_account='cash' THEN amount ELSE 0 END-CASE WHEN credit_account='cash' THEN amount ELSE 0 END AS amount
 FROM finance_journal WHERE debit_account='cash' OR credit_account='cash';

-- The notes are stored as {"5000":2,"1000":14,...}. The key "1" holds the total value of coins.
CREATE TABLE finance_cash_counts(
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL,
 counted_on TEXT NOT NULL CHECK(counted_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(counted_on) IS counted_on),
 notes TEXT NOT NULL CHECK(json_valid(notes) AND json_type(notes)='object'),
 counted INTEGER NOT NULL CHECK(typeof(counted)='integer' AND counted BETWEEN 0 AND 1000000000),
 expected INTEGER NOT NULL CHECK(typeof(expected)='integer'),
 note TEXT NOT NULL CHECK(length(note)<=300 AND (counted=expected OR length(trim(note))>=3)),
 counted_by TEXT NOT NULL,counted_at TEXT NOT NULL,UNIQUE(school_id,id),
 FOREIGN KEY(school_id,counted_by) REFERENCES users(school_id,id)
);

CREATE INDEX finance_cash_count_day ON finance_cash_counts(school_id,counted_on);

CREATE TABLE finance_cash_decisions(
 school_id TEXT NOT NULL,count_id TEXT NOT NULL,decision TEXT NOT NULL CHECK(decision IN('confirmed','rejected')),
 reason TEXT NOT NULL CHECK(length(reason)<=300),decided_by TEXT NOT NULL,decided_at TEXT NOT NULL,PRIMARY KEY(school_id,count_id),
 FOREIGN KEY(school_id,count_id) REFERENCES finance_cash_counts(school_id,id),FOREIGN KEY(school_id,decided_by) REFERENCES users(school_id,id)
);

CREATE VIEW finance_cash_status AS SELECT c.*,c.counted-c.expected AS difference,COALESCE(d.decision,'submitted') AS status,d.reason AS decision_reason,d.decided_by,d.decided_at
 FROM finance_cash_counts c LEFT JOIN finance_cash_decisions d ON d.school_id=c.school_id AND d.count_id=c.id;

-- The expected amount always comes from the ledger at the moment of saving, never from the person counting.
CREATE TRIGGER finance_cash_count_guard BEFORE INSERT ON finance_cash_counts WHEN
 NOT EXISTS(SELECT 1 FROM users u WHERE u.school_id=NEW.school_id AND u.id=NEW.counted_by AND u.active=1 AND u.role IN('admin','accountant'))
 OR NEW.counted_on>date('now','+5 hours')
 OR EXISTS(SELECT 1 FROM json_each(NEW.notes) WHERE key NOT IN('5000','1000','500','100','75','50','20','10','1') OR type<>'integer' OR value<0)
 OR NEW.counted<>(SELECT COALESCE(SUM(CAST(key AS INTEGER)*value),0) FROM json_each(NEW.notes))
 OR EXISTS(SELECT 1 FROM finance_cash_status s WHERE s.school_id=NEW.school_id AND s.counted_on>=NEW.counted_on AND s.status<>'rejected')
 OR NEW.expected<>(SELECT COALESCE(SUM(b.amount),0) FROM finance_cash_book b WHERE b.school_id=NEW.school_id AND b.posted_on<=NEW.counted_on)
 BEGIN SELECT RAISE(ABORT,'constraint failed: cash count is not valid'); END;

CREATE TRIGGER finance_cash_counts_no_update BEFORE UPDATE ON finance_cash_counts BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_cash_counts_no_delete BEFORE DELETE ON finance_cash_counts BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_cash_decision_guard BEFORE INSERT ON finance_cash_decisions WHEN
 NOT EXISTS(SELECT 1 FROM finance_cash_counts c JOIN users u ON u.school_id=c.school_id AND u.id=NEW.decided_by WHERE c.school_id=NEW.school_id AND c.id=NEW.count_id AND u.active=1 AND u.role='admin' AND c.counted_by<>NEW.decided_by
  AND ((NEW.decision='confirmed' AND c.counted=c.expected) OR length(trim(NEW.reason))>=3))
 BEGIN SELECT RAISE(ABORT,'constraint failed: a second person must check the cash'); END;

CREATE TRIGGER finance_cash_decisions_no_update BEFORE UPDATE ON finance_cash_decisions BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_cash_decisions_no_delete BEFORE DELETE ON finance_cash_decisions BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;
