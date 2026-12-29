-- Phase 3: student details, guardians shared by siblings, and parent accounts with several children.
-- Forward only. Existing guardian names stay on the student until contact details are entered.

CREATE TABLE student_profiles(
 student_id TEXT PRIMARY KEY,school_id TEXT NOT NULL,
 date_of_birth TEXT CHECK(date_of_birth IS NULL OR (length(date_of_birth)=10 AND date(date_of_birth) IS NOT NULL AND date(date_of_birth)=date_of_birth)),
 gender TEXT CHECK(gender IS NULL OR gender IN('Female','Male','Other')),
 address TEXT CHECK(address IS NULL OR length(trim(address)) BETWEEN 3 AND 300),
 updated_at TEXT NOT NULL,
 FOREIGN KEY(school_id,student_id) REFERENCES students(school_id,id)
);

CREATE TABLE guardians(
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL REFERENCES schools(id),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120),
 phone TEXT NOT NULL CHECK(phone GLOB '+[1-9]*' AND substr(phone,2) NOT GLOB '*[^0-9]*' AND length(phone) BETWEEN 9 AND 16),
 alt_phone TEXT CHECK(alt_phone IS NULL OR (alt_phone GLOB '+[1-9]*' AND substr(alt_phone,2) NOT GLOB '*[^0-9]*' AND length(alt_phone) BETWEEN 9 AND 16)),
 email TEXT CHECK(email IS NULL OR length(email) BETWEEN 5 AND 200),
 updated_at TEXT NOT NULL,
 UNIQUE(school_id,id)
);

CREATE UNIQUE INDEX guardians_identity ON guardians(school_id,phone,lower(name));

CREATE TABLE student_guardians(
 school_id TEXT NOT NULL,student_id TEXT NOT NULL,guardian_id TEXT NOT NULL,
 relation TEXT NOT NULL CHECK(relation IN('Father','Mother','Grandparent','Sibling','Uncle or aunt','Guardian','Other')),
 is_primary INTEGER NOT NULL CHECK(is_primary IN(0,1)),is_emergency INTEGER NOT NULL CHECK(is_emergency IN(0,1)),
 PRIMARY KEY(school_id,student_id,guardian_id),
 FOREIGN KEY(school_id,student_id) REFERENCES students(school_id,id),
 FOREIGN KEY(school_id,guardian_id) REFERENCES guardians(school_id,id)
);

CREATE UNIQUE INDEX student_guardians_primary ON student_guardians(school_id,student_id) WHERE is_primary=1;

CREATE INDEX student_guardians_guardian ON student_guardians(school_id,guardian_id,student_id);

-- Every family account and the children it may see. users.student_id stays the default child.
CREATE TABLE user_students(
 school_id TEXT NOT NULL,user_id TEXT NOT NULL,student_id TEXT NOT NULL,
 PRIMARY KEY(school_id,user_id,student_id),
 FOREIGN KEY(school_id,user_id) REFERENCES users(school_id,id),
 FOREIGN KEY(school_id,student_id) REFERENCES students(school_id,id)
);

CREATE INDEX user_students_student ON user_students(school_id,student_id,user_id);

INSERT INTO user_students SELECT school_id,id,student_id FROM users WHERE student_id IS NOT NULL;

CREATE TRIGGER family_user_created AFTER INSERT ON users WHEN NEW.student_id IS NOT NULL
 BEGIN INSERT OR IGNORE INTO user_students VALUES(NEW.school_id,NEW.id,NEW.student_id); END;

CREATE TRIGGER family_link_role BEFORE INSERT ON user_students WHEN NOT EXISTS(
 SELECT 1 FROM users u WHERE u.school_id=NEW.school_id AND u.id=NEW.user_id AND (u.role='parent' OR (u.role='student' AND u.student_id=NEW.student_id)))
 BEGIN SELECT RAISE(ABORT,'constraint failed: only a parent account can hold several children'); END;

CREATE TRIGGER family_link_default BEFORE DELETE ON user_students WHEN EXISTS(SELECT 1 FROM users u WHERE u.school_id=OLD.school_id AND u.id=OLD.user_id AND u.student_id=OLD.student_id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: a family account needs a default child'); END;

CREATE TRIGGER family_default_linked BEFORE UPDATE OF student_id ON users WHEN NEW.student_id IS NOT OLD.student_id AND NOT EXISTS(SELECT 1 FROM user_students l WHERE l.school_id=OLD.school_id AND l.user_id=OLD.id AND l.student_id=NEW.student_id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: a family account needs a default child'); END;

-- Keep the guardian name printed on registers equal to the primary guardian.
CREATE TRIGGER guardian_primary_insert AFTER INSERT ON student_guardians WHEN NEW.is_primary=1
 BEGIN UPDATE students SET guardian=(SELECT name FROM guardians WHERE school_id=NEW.school_id AND id=NEW.guardian_id) WHERE school_id=NEW.school_id AND id=NEW.student_id; END;

CREATE TRIGGER guardian_primary_update AFTER UPDATE OF is_primary ON student_guardians WHEN NEW.is_primary=1 AND OLD.is_primary=0
 BEGIN UPDATE students SET guardian=(SELECT name FROM guardians WHERE school_id=NEW.school_id AND id=NEW.guardian_id) WHERE school_id=NEW.school_id AND id=NEW.student_id; END;

CREATE TRIGGER guardian_renamed AFTER UPDATE OF name ON guardians WHEN NEW.name<>OLD.name
 BEGIN UPDATE students SET guardian=NEW.name WHERE school_id=NEW.school_id AND id IN(SELECT student_id FROM student_guardians WHERE school_id=NEW.school_id AND guardian_id=NEW.id AND is_primary=1); END;

CREATE TRIGGER audit_guardian_changes AFTER UPDATE ON guardians BEGIN
 INSERT INTO audit_changes(school_id,entity,entity_id,field,old_value,new_value) SELECT NEW.school_id,'guardian',NEW.id,'name',OLD.name,NEW.name WHERE NEW.name<>OLD.name;
 INSERT INTO audit_changes(school_id,entity,entity_id,field,old_value,new_value) SELECT NEW.school_id,'guardian',NEW.id,'phone',OLD.phone,NEW.phone WHERE NEW.phone<>OLD.phone;
 INSERT INTO audit_changes(school_id,entity,entity_id,field,old_value,new_value) SELECT NEW.school_id,'guardian',NEW.id,'alt_phone',OLD.alt_phone,NEW.alt_phone WHERE NEW.alt_phone IS NOT OLD.alt_phone;
 INSERT INTO audit_changes(school_id,entity,entity_id,field,old_value,new_value) SELECT NEW.school_id,'guardian',NEW.id,'email',OLD.email,NEW.email WHERE NEW.email IS NOT OLD.email;
 END;

CREATE TRIGGER audit_profile_changes AFTER UPDATE ON student_profiles BEGIN
 INSERT INTO audit_changes(school_id,entity,entity_id,field,old_value,new_value) SELECT NEW.school_id,'student',NEW.student_id,'date_of_birth',OLD.date_of_birth,NEW.date_of_birth WHERE NEW.date_of_birth IS NOT OLD.date_of_birth;
 INSERT INTO audit_changes(school_id,entity,entity_id,field,old_value,new_value) SELECT NEW.school_id,'student',NEW.student_id,'gender',OLD.gender,NEW.gender WHERE NEW.gender IS NOT OLD.gender;
 INSERT INTO audit_changes(school_id,entity,entity_id,field,old_value,new_value) SELECT NEW.school_id,'student',NEW.student_id,'address',OLD.address,NEW.address WHERE NEW.address IS NOT OLD.address;
 END;

CREATE TRIGGER audit_guardian_link_changes AFTER UPDATE ON student_guardians WHEN NEW.relation<>OLD.relation OR NEW.is_primary<>OLD.is_primary OR NEW.is_emergency<>OLD.is_emergency
 BEGIN INSERT INTO audit_changes(school_id,entity,entity_id,field,old_value,new_value)
 SELECT NEW.school_id,'student',NEW.student_id,'contact '||g.name,OLD.relation||CASE OLD.is_primary WHEN 1 THEN ', primary' ELSE '' END||CASE OLD.is_emergency WHEN 1 THEN ', emergency' ELSE '' END,NEW.relation||CASE NEW.is_primary WHEN 1 THEN ', primary' ELSE '' END||CASE NEW.is_emergency WHEN 1 THEN ', emergency' ELSE '' END FROM guardians g WHERE g.school_id=NEW.school_id AND g.id=NEW.guardian_id; END;

CREATE TRIGGER audit_guardian_link_removed AFTER DELETE ON student_guardians
 BEGIN INSERT INTO audit_changes(school_id,entity,entity_id,field,old_value,new_value) SELECT OLD.school_id,'student',OLD.student_id,'contact '||g.name,OLD.relation,NULL FROM guardians g WHERE g.school_id=OLD.school_id AND g.id=OLD.guardian_id; END;

-- A parent may act for any linked child, not only the default one.
DROP TRIGGER auth_write_check_session;

CREATE TRIGGER auth_write_check_session BEFORE INSERT ON auth_write_checks
 WHEN NOT EXISTS(SELECT 1 FROM sessions s JOIN users u ON u.id=s.user_id JOIN schools sc ON sc.id=u.school_id
 LEFT JOIN account_onboarding o ON o.school_id=u.school_id AND o.user_id=u.id
 WHERE s.token_hash=NEW.token_hash AND s.expires_at>CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)
 AND u.id=NEW.user_id AND u.school_id=NEW.school_id AND u.role=NEW.role
 AND ((u.student_id IS NULL AND NEW.student_id IS NULL) OR EXISTS(SELECT 1 FROM user_students l WHERE l.school_id=u.school_id AND l.user_id=u.id AND l.student_id=NEW.student_id))
 AND u.active=1 AND sc.demo=1 AND COALESCE(o.requires_change,0)=0)
 BEGIN SELECT RAISE(ABORT,'constraint failed: write session or authorization changed'); END;

DROP VIEW comm_case_access;

CREATE VIEW comm_case_access AS SELECT c.school_id,c.id AS case_id,u.id AS user_id,u.role
 FROM comm_cases c JOIN users u ON u.school_id=c.school_id AND u.active=1 JOIN students s ON s.school_id=c.school_id AND s.id=c.student_id
 WHERE u.role='admin' OR (u.role='parent' AND u.id=c.parent_id AND EXISTS(SELECT 1 FROM user_students l WHERE l.school_id=u.school_id AND l.user_id=u.id AND l.student_id=c.student_id)) OR
 (u.role='accountant' AND c.topic='Fees') OR (u.role='teacher' AND s.status='active' AND c.topic IN('Academic','Attendance') AND EXISTS(SELECT 1 FROM teacher_classes t WHERE t.school_id=c.school_id AND t.class_id=s.class_id AND t.user_id=u.id));

DROP VIEW comm_eligible_recipients;

-- One delivery per account, even when several of its children match.
CREATE VIEW comm_eligible_recipients AS
 SELECT m.school_id,m.id AS message_id,u.id AS user_id,u.role,NULL AS student_id,NULL AS class_id
 FROM comm_messages m JOIN users u ON u.school_id=m.school_id AND u.active=1 WHERE m.audience='staff' AND u.role IN('admin','teacher','accountant')
 UNION ALL
 SELECT m.school_id,m.id,u.id,u.role,s.id,s.class_id
 FROM comm_messages m JOIN users u ON u.school_id=m.school_id AND u.active=1 AND u.role IN('parent','student')
 JOIN students s ON s.school_id=u.school_id AND s.id=(
  SELECT MIN(k.id) FROM user_students l JOIN students k ON k.school_id=l.school_id AND k.id=l.student_id
  WHERE l.school_id=u.school_id AND l.user_id=u.id AND k.status='active' AND (
   m.audience='families' OR (m.audience='guardian' AND u.role='parent' AND k.id=m.student_id) OR
   (m.audience='class' AND ((m.kind='result' AND EXISTS(SELECT 1 FROM exam_subjects es JOIN marks x ON x.school_id=es.school_id AND x.subject_id=es.id WHERE es.school_id=m.school_id AND es.exam_id=m.source_id AND x.student_id=k.id)) OR (m.kind<>'result' AND k.class_id=m.class_id)))))
 WHERE m.audience<>'staff';

DROP VIEW comm_inbox_scope;

CREATE VIEW comm_inbox_scope AS SELECT r.*,m.status,m.ack_required FROM comm_recipients r JOIN users u ON u.school_id=r.school_id AND u.id=r.user_id
 JOIN comm_message_status m ON m.school_id=r.school_id AND m.id=r.message_id WHERE u.active=1 AND u.role=r.role
 AND (r.student_id IS NULL OR EXISTS(SELECT 1 FROM user_students l WHERE l.school_id=u.school_id AND l.user_id=u.id AND l.student_id=r.student_id)) AND m.status='published';

DROP TRIGGER comm_case_create_guard;

CREATE TRIGGER comm_case_create_guard BEFORE INSERT ON comm_cases WHEN NOT EXISTS(
 SELECT 1 FROM users u JOIN user_students l ON l.school_id=u.school_id AND l.user_id=u.id JOIN students s ON s.school_id=u.school_id AND s.id=l.student_id WHERE u.school_id=NEW.school_id AND u.id=NEW.parent_id AND u.active=1 AND u.role='parent' AND s.id=NEW.student_id AND s.status='active')
 BEGIN SELECT RAISE(ABORT,'constraint failed: case creation requires linked active parent'); END;
