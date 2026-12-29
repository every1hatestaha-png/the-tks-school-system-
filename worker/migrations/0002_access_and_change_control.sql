-- Phase 2: second-person approval, before/after audit values, MFA and account activation.
-- Forward only. Adds objects and rows; does not change existing school records.

CREATE TABLE access_control_policy(school_id TEXT PRIMARY KEY REFERENCES schools(id));

CREATE TABLE control_requests(
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL REFERENCES schools(id),
 kind TEXT NOT NULL CHECK(kind IN('student_concession','class_fee','account_create','account_enable','account_disable','account_reset')),
 target_id TEXT NOT NULL,
 old_value INTEGER,new_value INTEGER,
 subject TEXT,credential_hash TEXT,
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),
 created_by TEXT NOT NULL,created_at TEXT NOT NULL,
 UNIQUE(school_id,id),
 FOREIGN KEY(school_id,created_by) REFERENCES users(school_id,id),
 CHECK((kind IN('student_concession','class_fee') AND typeof(old_value)='integer' AND typeof(new_value)='integer' AND new_value BETWEEN 0 AND 100000000 AND old_value<>new_value)
  OR (kind NOT IN('student_concession','class_fee') AND old_value IS NULL AND new_value IS NULL)),
 CHECK((kind='account_create' AND subject IS NOT NULL AND json_valid(subject)) OR (kind<>'account_create' AND subject IS NULL)),
 CHECK((kind IN('account_create','account_reset'))=(credential_hash IS NOT NULL))
);

CREATE TABLE control_decisions(
 request_id TEXT PRIMARY KEY,school_id TEXT NOT NULL,
 decision TEXT NOT NULL CHECK(decision IN('approved','rejected','withdrawn')),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),
 activation_hash TEXT,
 decided_by TEXT NOT NULL,decided_at TEXT NOT NULL,
 FOREIGN KEY(school_id,request_id) REFERENCES control_requests(school_id,id),
 FOREIGN KEY(school_id,decided_by) REFERENCES users(school_id,id)
);

CREATE TABLE control_applications(request_id TEXT PRIMARY KEY REFERENCES control_requests(id),applied_at TEXT NOT NULL);

-- Holds a row only while an approved change is being applied, inside one statement.
CREATE TABLE control_gate(request_id TEXT PRIMARY KEY,school_id TEXT NOT NULL,kind TEXT NOT NULL,target_id TEXT NOT NULL);

CREATE TABLE account_activations(user_id TEXT PRIMARY KEY REFERENCES users(id),code_hash TEXT NOT NULL,created_at TEXT NOT NULL);

CREATE TABLE mfa_factors(
 user_id TEXT PRIMARY KEY REFERENCES users(id),secret_sealed TEXT NOT NULL,
 last_step INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,confirmed_at TEXT
);

CREATE TABLE mfa_recovery_codes(user_id TEXT NOT NULL REFERENCES users(id),code_hash TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(user_id,code_hash));

CREATE TABLE audit_changes(
 seq INTEGER PRIMARY KEY AUTOINCREMENT,school_id TEXT NOT NULL,audit_id TEXT REFERENCES audit(id),
 entity TEXT NOT NULL,entity_id TEXT NOT NULL,field TEXT NOT NULL,old_value TEXT,new_value TEXT,
 changed_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX control_requests_scope ON control_requests(school_id,created_at,id);

CREATE INDEX control_requests_target ON control_requests(school_id,target_id,kind);

CREATE INDEX audit_changes_event ON audit_changes(audit_id);

CREATE INDEX audit_changes_unlinked ON audit_changes(school_id,entity_id) WHERE audit_id IS NULL;

CREATE VIEW control_status AS
 SELECT r.*,COALESCE(d.decision,'pending') AS status,d.decided_by,d.decided_at,d.reason AS decision_reason
 FROM control_requests r LEFT JOIN control_decisions d ON d.request_id=r.id;

-- Who may decide what. Account changes fall back to an accountant only when no other administrator is ready to act:
-- past first sign-in and with two-step sign-in on.
CREATE VIEW control_reviewers AS
 SELECT r.id AS request_id,r.school_id,u.id AS user_id FROM control_requests r JOIN users u ON u.school_id=r.school_id AND u.active=1 AND u.id<>r.created_by AND u.id<>r.target_id
 WHERE u.role='admin' OR (u.role='accountant' AND r.kind LIKE 'account_%' AND NOT EXISTS(
  SELECT 1 FROM users a WHERE a.school_id=r.school_id AND a.role='admin' AND a.active=1 AND a.id<>r.created_by AND a.id<>r.target_id
   AND EXISTS(SELECT 1 FROM mfa_factors f WHERE f.user_id=a.id AND f.confirmed_at IS NOT NULL)
   AND NOT EXISTS(SELECT 1 FROM account_onboarding o WHERE o.school_id=a.school_id AND o.user_id=a.id AND o.requires_change=1)));

-- An approval is valid only while the record is still what the requester saw.
CREATE VIEW control_valid AS
 SELECT r.school_id,r.id FROM control_requests r JOIN users m ON m.school_id=r.school_id AND m.id=r.created_by AND m.active=1
 WHERE (m.role='admin' OR (m.role='accountant' AND r.kind IN('student_concession','class_fee'))) AND (
  (r.kind='student_concession' AND EXISTS(SELECT 1 FROM students s JOIN classes c ON c.school_id=s.school_id AND c.id=s.class_id WHERE s.school_id=r.school_id AND s.id=r.target_id AND s.concession=r.old_value AND r.new_value<=c.monthly_fee))
  OR (r.kind='class_fee' AND EXISTS(SELECT 1 FROM classes c WHERE c.school_id=r.school_id AND c.id=r.target_id AND c.monthly_fee=r.old_value
   AND r.new_value>=COALESCE((SELECT MAX(s.concession) FROM students s WHERE s.school_id=c.school_id AND s.class_id=c.id AND s.status='active'),0)))
  OR (r.kind='account_create' AND json_extract(r.subject,'$.role') IN('admin','accountant') AND length(trim(json_extract(r.subject,'$.name')))>0
   AND NOT EXISTS(SELECT 1 FROM users u WHERE u.id=r.target_id OR u.email=json_extract(r.subject,'$.email')))
  OR (r.kind='account_enable' AND r.target_id<>r.created_by AND EXISTS(SELECT 1 FROM users u WHERE u.school_id=r.school_id AND u.id=r.target_id AND u.role IN('admin','accountant') AND u.active=0))
  OR (r.kind='account_reset' AND r.target_id<>r.created_by AND EXISTS(SELECT 1 FROM users u WHERE u.school_id=r.school_id AND u.id=r.target_id AND u.role IN('admin','accountant') AND u.active=1))
  OR (r.kind='account_disable' AND r.target_id<>r.created_by AND EXISTS(SELECT 1 FROM users u WHERE u.school_id=r.school_id AND u.id=r.target_id AND u.role='admin' AND u.active=1))
 );

CREATE TRIGGER control_request_guard AFTER INSERT ON control_requests BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM control_valid v WHERE v.school_id=NEW.school_id AND v.id=NEW.id)
  THEN RAISE(ABORT,'constraint failed: control request is not valid') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM control_status x WHERE x.school_id=NEW.school_id AND x.id<>NEW.id AND x.status='pending' AND (
   (x.target_id=NEW.target_id AND (x.kind=NEW.kind OR (x.kind LIKE 'account_%' AND NEW.kind LIKE 'account_%')))
   OR (NEW.kind='account_create' AND x.kind='account_create' AND json_extract(x.subject,'$.email')=json_extract(NEW.subject,'$.email'))))
  THEN RAISE(ABORT,'constraint failed: control request already pending') END;
 END;

CREATE TRIGGER control_decision_guard BEFORE INSERT ON control_decisions BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM control_status r WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id AND r.status='pending')
  THEN RAISE(ABORT,'constraint failed: control request is already decided') END;
 SELECT CASE WHEN NEW.decision='withdrawn' AND NOT EXISTS(SELECT 1 FROM control_requests r JOIN users u ON u.id=r.created_by AND u.active=1 WHERE r.id=NEW.request_id AND r.created_by=NEW.decided_by)
  THEN RAISE(ABORT,'constraint failed: control decision needs a second person') END;
 SELECT CASE WHEN NEW.decision<>'withdrawn' AND NOT EXISTS(SELECT 1 FROM control_reviewers v WHERE v.request_id=NEW.request_id AND v.school_id=NEW.school_id AND v.user_id=NEW.decided_by)
  THEN RAISE(ABORT,'constraint failed: control decision needs a second person') END;
 SELECT CASE WHEN NEW.decision='approved' AND NOT EXISTS(SELECT 1 FROM control_valid v WHERE v.school_id=NEW.school_id AND v.id=NEW.request_id)
  THEN RAISE(ABORT,'constraint failed: control request is stale') END;
 SELECT CASE WHEN (NEW.decision='approved' AND EXISTS(SELECT 1 FROM control_requests r WHERE r.id=NEW.request_id AND r.kind IN('account_create','account_reset')))<>(NEW.activation_hash IS NOT NULL)
  THEN RAISE(ABORT,'constraint failed: activation code required') END;
 END;

CREATE TRIGGER control_gate_guard BEFORE INSERT ON control_gate WHEN NOT EXISTS(
 SELECT 1 FROM control_requests r JOIN control_decisions d ON d.request_id=r.id AND d.decision='approved'
 WHERE r.id=NEW.request_id AND r.school_id=NEW.school_id AND r.kind=NEW.kind AND r.target_id=NEW.target_id AND NOT EXISTS(SELECT 1 FROM control_applications a WHERE a.request_id=r.id))
 BEGIN SELECT RAISE(ABORT,'constraint failed: second person approval required'); END;

CREATE TRIGGER control_apply AFTER INSERT ON control_decisions WHEN NEW.decision='approved' BEGIN
 INSERT INTO control_gate SELECT id,school_id,kind,target_id FROM control_requests WHERE id=NEW.request_id;
 UPDATE students SET concession=(SELECT new_value FROM control_requests WHERE id=NEW.request_id)
  WHERE school_id=NEW.school_id AND id=(SELECT target_id FROM control_requests WHERE id=NEW.request_id AND kind='student_concession');
 UPDATE classes SET monthly_fee=(SELECT new_value FROM control_requests WHERE id=NEW.request_id)
  WHERE school_id=NEW.school_id AND id=(SELECT target_id FROM control_requests WHERE id=NEW.request_id AND kind='class_fee');
 INSERT INTO users SELECT target_id,school_id,json_extract(subject,'$.email'),json_extract(subject,'$.name'),json_extract(subject,'$.role'),credential_hash,NULL,1 FROM control_requests WHERE id=NEW.request_id AND kind='account_create';
 UPDATE users SET password_hash=(SELECT credential_hash FROM control_requests WHERE id=NEW.request_id)
  WHERE school_id=NEW.school_id AND id=(SELECT target_id FROM control_requests WHERE id=NEW.request_id AND kind='account_reset');
 UPDATE users SET active=(SELECT kind='account_enable' FROM control_requests WHERE id=NEW.request_id)
  WHERE school_id=NEW.school_id AND id=(SELECT target_id FROM control_requests WHERE id=NEW.request_id AND kind IN('account_enable','account_disable'));
 DELETE FROM sessions WHERE user_id=(SELECT target_id FROM control_requests WHERE id=NEW.request_id AND kind IN('account_reset','account_disable'));
 DELETE FROM mfa_recovery_codes WHERE user_id=(SELECT target_id FROM control_requests WHERE id=NEW.request_id AND kind='account_reset');
 DELETE FROM mfa_factors WHERE user_id=(SELECT target_id FROM control_requests WHERE id=NEW.request_id AND kind='account_reset');
 DELETE FROM account_onboarding WHERE school_id=NEW.school_id AND user_id=(SELECT target_id FROM control_requests WHERE id=NEW.request_id AND kind='account_reset');
 DELETE FROM account_activations WHERE user_id=(SELECT target_id FROM control_requests WHERE id=NEW.request_id AND kind='account_reset');
 INSERT INTO account_onboarding SELECT school_id,target_id,1 FROM control_requests WHERE id=NEW.request_id AND kind IN('account_create','account_reset');
 INSERT INTO account_activations SELECT target_id,NEW.activation_hash,NEW.decided_at FROM control_requests WHERE id=NEW.request_id AND kind IN('account_create','account_reset');
 INSERT INTO control_applications VALUES(NEW.request_id,NEW.decided_at);
 DELETE FROM control_gate WHERE request_id=NEW.request_id;
 END;

CREATE TRIGGER control_student_insert BEFORE INSERT ON students WHEN NEW.concession<>0 AND EXISTS(SELECT 1 FROM access_control_policy WHERE school_id=NEW.school_id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: second person approval required'); END;

CREATE TRIGGER control_student_concession BEFORE UPDATE OF concession ON students WHEN NEW.concession<>OLD.concession AND EXISTS(SELECT 1 FROM access_control_policy WHERE school_id=OLD.school_id)
 AND NOT EXISTS(SELECT 1 FROM control_gate g WHERE g.school_id=OLD.school_id AND g.kind='student_concession' AND g.target_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: second person approval required'); END;

CREATE TRIGGER control_class_insert BEFORE INSERT ON classes WHEN NEW.monthly_fee<>0 AND EXISTS(SELECT 1 FROM access_control_policy WHERE school_id=NEW.school_id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: second person approval required'); END;

CREATE TRIGGER control_class_fee BEFORE UPDATE OF monthly_fee ON classes WHEN NEW.monthly_fee<>OLD.monthly_fee AND EXISTS(SELECT 1 FROM access_control_policy WHERE school_id=OLD.school_id)
 AND NOT EXISTS(SELECT 1 FROM control_gate g WHERE g.school_id=OLD.school_id AND g.kind='class_fee' AND g.target_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: second person approval required'); END;

CREATE TRIGGER control_user_insert BEFORE INSERT ON users WHEN NEW.role IN('admin','accountant') AND EXISTS(SELECT 1 FROM access_control_policy WHERE school_id=NEW.school_id)
 AND NOT EXISTS(SELECT 1 FROM control_gate g WHERE g.school_id=NEW.school_id AND g.kind='account_create' AND g.target_id=NEW.id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: second person approval required'); END;

CREATE TRIGGER control_user_access BEFORE UPDATE OF role,active ON users WHEN EXISTS(SELECT 1 FROM access_control_policy WHERE school_id=OLD.school_id) AND (
 NEW.role<>OLD.role
 OR (NEW.active=1 AND OLD.active=0 AND OLD.role IN('admin','accountant') AND NOT EXISTS(SELECT 1 FROM control_gate g WHERE g.school_id=OLD.school_id AND g.kind='account_enable' AND g.target_id=OLD.id))
 OR (NEW.active=0 AND OLD.active=1 AND OLD.role='admin' AND NOT EXISTS(SELECT 1 FROM control_gate g WHERE g.school_id=OLD.school_id AND g.kind='account_disable' AND g.target_id=OLD.id)))
 BEGIN SELECT RAISE(ABORT,'constraint failed: second person approval required'); END;

-- A new section starts at zero tuition. Do not bill it until its first fee has been approved.
CREATE TRIGGER control_challan_unapproved_fee BEFORE INSERT ON challans
 WHEN EXISTS(SELECT 1 FROM classes c WHERE c.school_id=NEW.school_id AND c.id=NEW.class_id AND c.monthly_fee=0)
 AND EXISTS(SELECT 1 FROM control_requests r WHERE r.school_id=NEW.school_id AND r.kind='class_fee' AND r.target_id=NEW.class_id)
 AND NOT EXISTS(SELECT 1 FROM control_status r WHERE r.school_id=NEW.school_id AND r.kind='class_fee' AND r.target_id=NEW.class_id AND r.status='approved')
 BEGIN SELECT RAISE(ABORT,'constraint failed: class fee has never been approved'); END;

CREATE TRIGGER control_requests_no_update BEFORE UPDATE ON control_requests BEGIN SELECT RAISE(ABORT,'constraint failed: immutable control record'); END;

CREATE TRIGGER control_requests_no_delete BEFORE DELETE ON control_requests BEGIN SELECT RAISE(ABORT,'constraint failed: immutable control record'); END;

CREATE TRIGGER control_decisions_no_update BEFORE UPDATE ON control_decisions BEGIN SELECT RAISE(ABORT,'constraint failed: immutable control record'); END;

CREATE TRIGGER control_decisions_no_delete BEFORE DELETE ON control_decisions BEGIN SELECT RAISE(ABORT,'constraint failed: immutable control record'); END;

CREATE TRIGGER control_applications_no_update BEFORE UPDATE ON control_applications BEGIN SELECT RAISE(ABORT,'constraint failed: immutable control record'); END;

CREATE TRIGGER control_applications_no_delete BEFORE DELETE ON control_applications BEGIN SELECT RAISE(ABORT,'constraint failed: immutable control record'); END;

CREATE TRIGGER access_policy_no_update BEFORE UPDATE ON access_control_policy BEGIN SELECT RAISE(ABORT,'constraint failed: immutable control record'); END;

CREATE TRIGGER access_policy_no_delete BEFORE DELETE ON access_control_policy BEGIN SELECT RAISE(ABORT,'constraint failed: immutable control record'); END;

CREATE TRIGGER audit_student_changes AFTER UPDATE ON students WHEN NEW.name<>OLD.name OR NEW.guardian<>OLD.guardian OR NEW.concession<>OLD.concession OR (NEW.roll<>OLD.roll AND NEW.class_id=OLD.class_id AND NEW.roll NOT LIKE '~bulk:%' AND OLD.roll NOT LIKE '~bulk:%') BEGIN
 INSERT INTO audit_changes(school_id,entity,entity_id,field,old_value,new_value) SELECT NEW.school_id,'student',NEW.id,'name',OLD.name,NEW.name WHERE NEW.name<>OLD.name;
 INSERT INTO audit_changes(school_id,entity,entity_id,field,old_value,new_value) SELECT NEW.school_id,'student',NEW.id,'guardian',OLD.guardian,NEW.guardian WHERE NEW.guardian<>OLD.guardian;
 INSERT INTO audit_changes(school_id,entity,entity_id,field,old_value,new_value) SELECT NEW.school_id,'student',NEW.id,'concession',OLD.concession,NEW.concession WHERE NEW.concession<>OLD.concession;
 INSERT INTO audit_changes(school_id,entity,entity_id,field,old_value,new_value) SELECT NEW.school_id,'student',NEW.id,'roll',OLD.roll,NEW.roll WHERE NEW.roll<>OLD.roll AND NEW.class_id=OLD.class_id AND NEW.roll NOT LIKE '~bulk:%' AND OLD.roll NOT LIKE '~bulk:%';
 END;

CREATE TRIGGER audit_class_changes AFTER UPDATE ON classes WHEN NEW.room<>OLD.room OR NEW.capacity<>OLD.capacity OR NEW.monthly_fee<>OLD.monthly_fee BEGIN
 INSERT INTO audit_changes(school_id,entity,entity_id,field,old_value,new_value) SELECT NEW.school_id,'class',NEW.id,'room',OLD.room,NEW.room WHERE NEW.room<>OLD.room;
 INSERT INTO audit_changes(school_id,entity,entity_id,field,old_value,new_value) SELECT NEW.school_id,'class',NEW.id,'capacity',OLD.capacity,NEW.capacity WHERE NEW.capacity<>OLD.capacity;
 INSERT INTO audit_changes(school_id,entity,entity_id,field,old_value,new_value) SELECT NEW.school_id,'class',NEW.id,'monthly_fee',OLD.monthly_fee,NEW.monthly_fee WHERE NEW.monthly_fee<>OLD.monthly_fee;
 END;

CREATE TRIGGER audit_user_changes AFTER UPDATE OF active ON users WHEN NEW.active<>OLD.active
 BEGIN INSERT INTO audit_changes(school_id,entity,entity_id,field,old_value,new_value) VALUES(NEW.school_id,'user',NEW.id,'active',OLD.active,NEW.active); END;

CREATE TRIGGER audit_link_changes AFTER INSERT ON audit
 BEGIN UPDATE audit_changes SET audit_id=NEW.id WHERE school_id=NEW.school_id AND entity_id=NEW.entity_id AND audit_id IS NULL; END;

CREATE TRIGGER audit_changes_no_delete BEFORE DELETE ON audit_changes BEGIN SELECT RAISE(ABORT,'constraint failed: audit event is immutable'); END;

CREATE TRIGGER audit_changes_no_update BEFORE UPDATE ON audit_changes WHEN OLD.audit_id IS NOT NULL OR NEW.audit_id IS NULL OR NEW.seq<>OLD.seq OR NEW.school_id<>OLD.school_id OR NEW.entity<>OLD.entity OR NEW.entity_id<>OLD.entity_id OR NEW.field<>OLD.field OR NEW.old_value IS NOT OLD.old_value OR NEW.new_value IS NOT OLD.new_value OR NEW.changed_at<>OLD.changed_at
 BEGIN SELECT RAISE(ABORT,'constraint failed: audit event is immutable'); END;

INSERT INTO access_control_policy SELECT id FROM schools;
