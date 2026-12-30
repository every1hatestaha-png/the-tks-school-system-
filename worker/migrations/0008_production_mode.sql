-- The database knows whether it holds synthetic or real records, so the two can never be mixed.
CREATE TABLE deployment_mode(
 id INTEGER PRIMARY KEY CHECK(id=1),
 mode TEXT NOT NULL CHECK(mode IN('staging','production')),
 secret_check TEXT,
 changed_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

INSERT INTO deployment_mode(id,mode) VALUES(1,'staging');

-- The mode is chosen once, while the database is still empty. The secret check is written once.
CREATE TRIGGER deployment_mode_guard BEFORE UPDATE ON deployment_mode WHEN NEW.id<>OLD.id
 OR (NEW.mode<>OLD.mode AND (OLD.mode='production' OR EXISTS(SELECT 1 FROM schools)))
 OR (OLD.secret_check IS NOT NULL AND NEW.secret_check IS NOT OLD.secret_check)
 BEGIN SELECT RAISE(ABORT,'constraint failed: deployment mode is fixed'); END;

CREATE TRIGGER deployment_mode_no_delete BEFORE DELETE ON deployment_mode BEGIN SELECT RAISE(ABORT,'constraint failed: deployment mode is fixed'); END;

CREATE TRIGGER school_mode_insert BEFORE INSERT ON schools WHEN NEW.demo<>(SELECT CASE mode WHEN 'production' THEN 0 ELSE 1 END FROM deployment_mode)
 BEGIN SELECT RAISE(ABORT,'constraint failed: school does not match the deployment mode'); END;

CREATE TRIGGER school_mode_update BEFORE UPDATE OF id,demo ON schools WHEN NEW.id<>OLD.id OR NEW.demo<>OLD.demo
 BEGIN SELECT RAISE(ABORT,'constraint failed: school does not match the deployment mode'); END;

DROP TRIGGER auth_write_check_session;

CREATE TRIGGER auth_write_check_session BEFORE INSERT ON auth_write_checks
 WHEN NOT EXISTS(SELECT 1 FROM sessions s JOIN users u ON u.id=s.user_id JOIN schools sc ON sc.id=u.school_id
 LEFT JOIN account_onboarding o ON o.school_id=u.school_id AND o.user_id=u.id
 WHERE s.token_hash=NEW.token_hash AND s.expires_at>CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)
 AND u.id=NEW.user_id AND u.school_id=NEW.school_id AND u.role=NEW.role
 AND ((u.student_id IS NULL AND NEW.student_id IS NULL) OR EXISTS(SELECT 1 FROM user_students l WHERE l.school_id=u.school_id AND l.user_id=u.id AND l.student_id=NEW.student_id))
 AND u.active=1 AND sc.demo=(SELECT CASE mode WHEN 'production' THEN 0 ELSE 1 END FROM deployment_mode) AND COALESCE(o.requires_change,0)=0)
 BEGIN SELECT RAISE(ABORT,'constraint failed: write session or authorization changed'); END;
