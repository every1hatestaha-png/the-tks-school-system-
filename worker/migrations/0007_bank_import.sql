-- Bank statement import. The matching and finalization rules stay the same.
-- A set of matches is checked once as a whole, instead of reading the whole ledger again for every line.
CREATE INDEX finance_bank_line_statement ON finance_bank_lines(school_id,statement_id,entry_on);

CREATE INDEX finance_bank_match_event ON finance_bank_matches(school_id,event_id);

CREATE TABLE finance_bank_match_sets(
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL,statement_id TEXT NOT NULL,
 pairs TEXT NOT NULL CHECK(json_valid(pairs) AND json_type(pairs)='array' AND json_array_length(pairs) BETWEEN 1 AND 2000),
 matched_by TEXT NOT NULL,matched_at TEXT NOT NULL,UNIQUE(school_id,id),
 FOREIGN KEY(school_id,statement_id) REFERENCES finance_bank_statements(school_id,id),FOREIGN KEY(school_id,matched_by) REFERENCES users(school_id,id)
);

CREATE TRIGGER finance_bank_match_sets_no_update BEFORE UPDATE ON finance_bank_match_sets BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_bank_match_sets_no_delete BEFORE DELETE ON finance_bank_match_sets BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

-- Holds a row only while a checked set is being written, inside the same statement.
CREATE TABLE finance_bank_match_open(school_id TEXT PRIMARY KEY,set_id TEXT NOT NULL,FOREIGN KEY(school_id,set_id) REFERENCES finance_bank_match_sets(school_id,id));

CREATE TRIGGER finance_bank_match_open_guard BEFORE INSERT ON finance_bank_match_open WHEN NOT EXISTS(SELECT 1 FROM finance_bank_match_sets s WHERE s.school_id=NEW.school_id AND s.id=NEW.set_id)
 OR EXISTS(SELECT 1 FROM finance_bank_match_sets s JOIN finance_bank_matches m ON m.school_id=s.school_id AND m.line_id=json_extract(s.pairs,'$[0].line_id') WHERE s.school_id=NEW.school_id AND s.id=NEW.set_id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: invalid or duplicate bank match'); END;

CREATE TRIGGER finance_bank_match_open_no_update BEFORE UPDATE ON finance_bank_match_open BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_bank_match_set_validate BEFORE INSERT ON finance_bank_match_sets WHEN
 NOT EXISTS(SELECT 1 FROM finance_bank_statements s JOIN users u ON u.school_id=s.school_id AND u.id=NEW.matched_by WHERE s.school_id=NEW.school_id AND s.id=NEW.statement_id AND u.active=1 AND u.role IN('admin','accountant')
  AND NOT EXISTS(SELECT 1 FROM finance_bank_resolutions r WHERE r.school_id=s.school_id AND r.statement_id=s.id))
 OR EXISTS(WITH pair AS MATERIALIZED(SELECT json_extract(value,'$.line_id') AS line_id,json_extract(value,'$.event_id') AS event_id FROM json_each(NEW.pairs)),
  eligible AS MATERIALIZED(SELECT event_id,amount FROM finance_bank_eligible WHERE school_id=NEW.school_id AND statement_id=NEW.statement_id)
  SELECT 1 FROM pair p LEFT JOIN finance_bank_lines l ON l.id=p.line_id AND l.school_id=NEW.school_id AND l.statement_id=NEW.statement_id LEFT JOIN eligible e ON e.event_id=p.event_id
  WHERE l.id IS NULL OR e.event_id IS NULL OR e.amount<>l.amount
   OR EXISTS(SELECT 1 FROM finance_bank_deferred d WHERE d.school_id=NEW.school_id AND d.statement_id=NEW.statement_id AND d.event_id=p.event_id)
   OR EXISTS(SELECT 1 FROM finance_bank_matches m WHERE m.school_id=NEW.school_id AND m.line_id=p.line_id)
   OR EXISTS(SELECT 1 FROM finance_bank_matches m JOIN finance_bank_lines x ON x.school_id=m.school_id AND x.id=m.line_id LEFT JOIN finance_bank_resolutions r ON r.school_id=x.school_id AND r.statement_id=x.statement_id WHERE m.school_id=NEW.school_id AND m.event_id=p.event_id AND COALESCE(r.status,'draft')<>'void'))
 OR (SELECT COUNT(*)<>COUNT(DISTINCT json_extract(value,'$.line_id')) OR COUNT(*)<>COUNT(DISTINCT json_extract(value,'$.event_id')) FROM json_each(NEW.pairs))
 BEGIN SELECT RAISE(ABORT,'constraint failed: invalid or duplicate bank match'); END;

CREATE TRIGGER finance_bank_match_set_apply AFTER INSERT ON finance_bank_match_sets BEGIN
 INSERT INTO finance_bank_match_open VALUES(NEW.school_id,NEW.id);
 INSERT INTO finance_bank_matches SELECT NEW.school_id,json_extract(value,'$.line_id'),json_extract(value,'$.event_id'),NEW.matched_by,NEW.matched_at FROM json_each(NEW.pairs);
 DELETE FROM finance_bank_match_open WHERE school_id=NEW.school_id;
END;

DROP TRIGGER finance_bank_match_validate;

CREATE TRIGGER finance_bank_match_validate BEFORE INSERT ON finance_bank_matches WHEN NOT EXISTS(SELECT 1 FROM finance_bank_match_open o WHERE o.school_id=NEW.school_id) AND (NOT EXISTS(SELECT 1 FROM finance_bank_lines l JOIN finance_bank_statements s ON s.school_id=l.school_id AND s.id=l.statement_id JOIN finance_bank_eligible b ON b.school_id=l.school_id AND b.statement_id=s.id AND b.event_id=NEW.event_id JOIN users u ON u.school_id=NEW.school_id AND u.id=NEW.matched_by
 WHERE l.school_id=NEW.school_id AND l.id=NEW.line_id AND l.amount=b.amount AND u.active=1 AND u.role IN('admin','accountant') AND NOT EXISTS(SELECT 1 FROM finance_bank_resolutions r WHERE r.school_id=s.school_id AND r.statement_id=s.id) AND NOT EXISTS(SELECT 1 FROM finance_bank_deferred d WHERE d.school_id=s.school_id AND d.statement_id=s.id AND d.event_id=b.event_id))
 OR EXISTS(SELECT 1 FROM finance_bank_matches m JOIN finance_bank_lines l ON l.school_id=m.school_id AND l.id=m.line_id LEFT JOIN finance_bank_resolutions r ON r.school_id=l.school_id AND r.statement_id=l.statement_id WHERE m.school_id=NEW.school_id AND m.event_id=NEW.event_id AND COALESCE(r.status,'draft')<>'void'))
 BEGIN SELECT RAISE(ABORT,'constraint failed: invalid or duplicate bank match'); END;

DROP TRIGGER finance_bank_resolve_validate;

CREATE TRIGGER finance_bank_resolve_validate BEFORE INSERT ON finance_bank_resolutions WHEN NOT EXISTS(SELECT 1 FROM finance_bank_status s JOIN users u ON u.school_id=s.school_id AND u.id=NEW.actor_id WHERE s.school_id=NEW.school_id AND s.id=NEW.statement_id AND s.status='draft' AND u.active=1 AND u.role='admin' AND (NEW.status='void' OR (s.created_by<>NEW.actor_id AND s.line_count=s.matched_count AND s.opening+s.line_total=s.closing AND ((s.previous_month IS NULL AND s.opening=s.book_opening) OR (s.previous_month=strftime('%Y-%m',date(s.month||'-01','-1 month')) AND s.opening=s.previous_closing)) AND s.closing+s.deferred_total=s.book_closing AND s.unmatched_book=s.deferred_count
 AND NOT EXISTS(WITH eligible AS MATERIALIZED(SELECT event_id,amount FROM finance_bank_eligible WHERE school_id=NEW.school_id AND statement_id=NEW.statement_id),
  used AS MATERIALIZED(SELECT event_id,amount FROM finance_bank_deferred WHERE school_id=NEW.school_id AND statement_id=NEW.statement_id
   UNION ALL SELECT m.event_id,l.amount FROM finance_bank_lines l JOIN finance_bank_matches m ON m.school_id=l.school_id AND m.line_id=l.id WHERE l.school_id=NEW.school_id AND l.statement_id=NEW.statement_id)
  SELECT 1 FROM used LEFT JOIN eligible e ON e.event_id=used.event_id AND e.amount=used.amount WHERE e.event_id IS NULL)
 AND (s.previous_month IS NOT NULL OR NOT EXISTS(SELECT 1 FROM finance_bank_book b WHERE b.school_id=s.school_id AND substr(b.posted_on,1,7)<s.month AND substr(b.posted_on,1,7)>COALESCE((SELECT MAX(closed_through) FROM finance_period_closures WHERE school_id=s.school_id),'0000-00')))
 AND NOT EXISTS(SELECT 1 FROM finance_bank_statements later JOIN finance_bank_resolutions x ON x.school_id=later.school_id AND x.statement_id=later.id WHERE later.school_id=s.school_id AND later.month>s.month AND x.status='finalized')))) BEGIN SELECT RAISE(ABORT,'constraint failed: bank statement is not fully reconciled or independent approval required'); END;
