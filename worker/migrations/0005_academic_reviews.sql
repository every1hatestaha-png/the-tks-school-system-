-- Phase 5: a second person checks results, corrections to published marks, and changes to old attendance.
-- Forward only. Existing published results, marks and attendance are not touched.

CREATE TABLE academic_requests(
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN('result','mark','attendance')),
 exam_id TEXT,subject_id TEXT,student_id TEXT,old_value INTEGER,new_value INTEGER,day TEXT,
 reason TEXT NOT NULL CHECK(length(reason)<=300 AND (kind='result' OR length(trim(reason))>=3)),
 created_by TEXT NOT NULL,created_at TEXT NOT NULL,
 CHECK((kind='result' AND exam_id IS NOT NULL AND subject_id IS NULL AND student_id IS NULL AND day IS NULL AND old_value IS NULL AND new_value IS NULL)
  OR (kind='mark' AND exam_id IS NOT NULL AND subject_id IS NOT NULL AND student_id IS NOT NULL AND day IS NULL AND typeof(old_value)='integer' AND typeof(new_value)='integer' AND old_value<>new_value)
  OR (kind='attendance' AND day IS NOT NULL AND exam_id IS NULL AND subject_id IS NULL AND student_id IS NULL AND old_value IS NULL AND new_value IS NULL)),
 FOREIGN KEY(school_id,exam_id) REFERENCES exams(school_id,id),FOREIGN KEY(school_id,subject_id) REFERENCES exam_subjects(school_id,id),
 FOREIGN KEY(school_id,student_id) REFERENCES students(school_id,id),FOREIGN KEY(school_id,created_by) REFERENCES users(school_id,id)
);

CREATE INDEX academic_requests_exam ON academic_requests(school_id,exam_id,subject_id,student_id);

CREATE INDEX academic_requests_recent ON academic_requests(school_id,created_at);

CREATE TABLE academic_attendance_items(
 request_id TEXT NOT NULL REFERENCES academic_requests(id),school_id TEXT NOT NULL,student_id TEXT NOT NULL,day TEXT NOT NULL,
 old_status TEXT CHECK(old_status IS NULL OR old_status IN('Present','Absent','Late','Leave')),
 new_status TEXT NOT NULL CHECK(new_status IN('Present','Absent','Late','Leave') AND new_status IS NOT old_status),
 PRIMARY KEY(request_id,student_id),FOREIGN KEY(school_id,student_id) REFERENCES students(school_id,id)
);

CREATE INDEX academic_attendance_items_day ON academic_attendance_items(school_id,student_id,day);

-- grading keeps the scale in force on the day the result was approved, so old report cards never change.
CREATE TABLE academic_decisions(
 request_id TEXT PRIMARY KEY REFERENCES academic_requests(id),school_id TEXT NOT NULL,
 decision TEXT NOT NULL CHECK(decision IN('approved','rejected','withdrawn')),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),
 grading TEXT CHECK(grading IS NULL OR json_valid(grading)),decided_by TEXT NOT NULL,decided_at TEXT NOT NULL,
 FOREIGN KEY(school_id,decided_by) REFERENCES users(school_id,id)
);

CREATE INDEX audit_entity_event ON audit(school_id,entity_id,event);

CREATE VIEW academic_request_status AS
 SELECT r.*,COALESCE(d.decision,'pending') AS status,d.reason AS decision_reason,d.grading,d.decided_by,d.decided_at,r.rowid AS seq
 FROM academic_requests r LEFT JOIN academic_decisions d ON d.request_id=r.id;

-- The marks table always keeps the first published value. Everything that shows a result reads this view.
CREATE VIEW marks_current AS
 SELECT m.school_id,m.subject_id,m.student_id,m.obtained AS original,
 COALESCE((SELECT r.new_value FROM academic_requests r JOIN exam_subjects es ON es.school_id=r.school_id AND es.id=r.subject_id AND es.exam_id=r.exam_id JOIN academic_decisions d ON d.request_id=r.id AND d.decision='approved'
  WHERE r.kind='mark' AND r.school_id=m.school_id AND r.exam_id=(SELECT x.exam_id FROM exam_subjects x WHERE x.id=m.subject_id) AND r.subject_id=m.subject_id AND r.student_id=m.student_id ORDER BY d.rowid DESC LIMIT 1),m.obtained) AS obtained
 FROM marks m;

CREATE TRIGGER academic_request_guard BEFORE INSERT ON academic_requests BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users u WHERE u.school_id=NEW.school_id AND u.id=NEW.created_by AND u.active=1 AND (u.role='admin' OR (u.role='teacher' AND (NEW.kind='attendance'
  OR EXISTS(SELECT 1 FROM exams e JOIN teacher_classes t ON t.school_id=e.school_id AND t.class_id=e.class_id WHERE e.school_id=NEW.school_id AND e.id=NEW.exam_id AND t.user_id=u.id)))))
  THEN RAISE(ABORT,'constraint failed: academic request is not allowed') END;
 SELECT CASE WHEN NEW.kind='result' AND NOT EXISTS(SELECT 1 FROM exams e WHERE e.school_id=NEW.school_id AND e.id=NEW.exam_id AND e.published=0 AND e.date<=date('now','+5 hours'))
  THEN RAISE(ABORT,'constraint failed: academic request is not allowed') END;
 SELECT CASE WHEN NEW.kind='mark' AND NOT EXISTS(SELECT 1 FROM exams e JOIN exam_subjects s ON s.school_id=e.school_id AND s.exam_id=e.id JOIN marks_current m ON m.school_id=s.school_id AND m.subject_id=s.id
  WHERE e.school_id=NEW.school_id AND e.id=NEW.exam_id AND e.published=1 AND s.id=NEW.subject_id AND m.student_id=NEW.student_id AND m.obtained=NEW.old_value AND NEW.new_value BETWEEN 0 AND s.total)
  THEN RAISE(ABORT,'constraint failed: academic record changed') END;
 SELECT CASE WHEN NEW.kind='attendance' AND NOT(NEW.day<date('now','+5 hours','-3 days'))
  THEN RAISE(ABORT,'constraint failed: academic request is not allowed') END;
 SELECT CASE WHEN NEW.kind<>'attendance' AND EXISTS(SELECT 1 FROM academic_request_status r WHERE r.school_id=NEW.school_id AND r.exam_id=NEW.exam_id AND r.kind=NEW.kind AND r.subject_id IS NEW.subject_id AND r.student_id IS NEW.student_id AND r.status='pending')
  THEN RAISE(ABORT,'constraint failed: academic request is already pending') END;
 END;

CREATE TRIGGER academic_attendance_item_guard BEFORE INSERT ON academic_attendance_items BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM academic_request_status r WHERE r.id=NEW.request_id AND r.school_id=NEW.school_id AND r.kind='attendance' AND r.day=NEW.day AND r.status='pending')
  THEN RAISE(ABORT,'constraint failed: academic request is not allowed') END;
 SELECT CASE WHEN (SELECT a.status FROM attendance a WHERE a.school_id=NEW.school_id AND a.student_id=NEW.student_id AND a.day=NEW.day) IS NOT NEW.old_status
  THEN RAISE(ABORT,'constraint failed: academic record changed') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM academic_attendance_items i JOIN academic_request_status r ON r.id=i.request_id WHERE i.school_id=NEW.school_id AND i.student_id=NEW.student_id AND i.day=NEW.day AND r.status='pending' AND i.request_id<>NEW.request_id)
  THEN RAISE(ABORT,'constraint failed: academic request is already pending') END;
 END;

CREATE TRIGGER academic_decision_guard BEFORE INSERT ON academic_decisions BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM academic_request_status r WHERE r.id=NEW.request_id AND r.school_id=NEW.school_id AND r.status='pending')
  THEN RAISE(ABORT,'constraint failed: academic request is already decided') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM academic_requests r JOIN users u ON u.school_id=r.school_id AND u.id=NEW.decided_by AND u.active=1 WHERE r.id=NEW.request_id
  AND ((NEW.decision='withdrawn' AND u.id=r.created_by) OR (NEW.decision<>'withdrawn' AND u.role='admin' AND u.id<>r.created_by)))
  THEN RAISE(ABORT,'constraint failed: academic request needs a second person') END;
 SELECT CASE WHEN NEW.decision='approved' AND EXISTS(SELECT 1 FROM academic_requests r JOIN audit a ON a.school_id=r.school_id AND a.entity_id=r.exam_id AND a.event='exam.marks_saved' AND a.actor_id=NEW.decided_by WHERE r.id=NEW.request_id AND r.kind='result')
  THEN RAISE(ABORT,'constraint failed: reviewer entered these marks') END;
 SELECT CASE WHEN NEW.decision='approved' AND (
  EXISTS(SELECT 1 FROM academic_requests r WHERE r.id=NEW.request_id AND r.kind='mark' AND r.old_value IS NOT (SELECT m.obtained FROM marks_current m WHERE m.school_id=r.school_id AND m.subject_id=r.subject_id AND m.student_id=r.student_id))
  OR EXISTS(SELECT 1 FROM academic_attendance_items i WHERE i.request_id=NEW.request_id AND i.old_status IS NOT (SELECT a.status FROM attendance a WHERE a.school_id=i.school_id AND a.student_id=i.student_id AND a.day=i.day))
  OR EXISTS(SELECT 1 FROM academic_requests r WHERE r.id=NEW.request_id AND r.kind='attendance' AND NOT EXISTS(SELECT 1 FROM academic_attendance_items i WHERE i.request_id=r.id)))
  THEN RAISE(ABORT,'constraint failed: academic record changed') END;
 END;

CREATE TRIGGER academic_decision_apply AFTER INSERT ON academic_decisions WHEN NEW.decision='approved' BEGIN
 UPDATE exams SET published=1 WHERE school_id=NEW.school_id AND id=(SELECT r.exam_id FROM academic_requests r WHERE r.id=NEW.request_id AND r.kind='result');
 INSERT INTO attendance SELECT i.school_id,i.student_id,i.day,i.new_status,'Manual',NEW.decided_by,NEW.decided_at FROM academic_attendance_items i WHERE i.request_id=NEW.request_id
  ON CONFLICT(school_id,student_id,day) DO UPDATE SET status=excluded.status,source=excluded.source,marked_by=excluded.marked_by,updated_at=excluded.updated_at;
 END;

CREATE TRIGGER exam_publication_reviewed BEFORE UPDATE OF published ON exams WHEN NEW.published=1 AND OLD.published=0
 AND NOT EXISTS(SELECT 1 FROM academic_request_status r WHERE r.school_id=NEW.school_id AND r.exam_id=NEW.id AND r.kind='result' AND r.status='approved')
 BEGIN SELECT RAISE(ABORT,'constraint failed: result needs a second person'); END;

-- While a result waits for review nobody can change what the reviewer is looking at.
CREATE TRIGGER marks_in_review_insert BEFORE INSERT ON marks WHEN EXISTS(SELECT 1 FROM exam_subjects es JOIN academic_request_status r ON r.school_id=es.school_id AND r.exam_id=es.exam_id WHERE es.school_id=NEW.school_id AND es.id=NEW.subject_id AND r.kind='result' AND r.status='pending')
 BEGIN SELECT RAISE(ABORT,'constraint failed: result is waiting for review'); END;

CREATE TRIGGER exam_subjects_in_review_insert BEFORE INSERT ON exam_subjects WHEN EXISTS(SELECT 1 FROM academic_request_status r WHERE r.school_id=NEW.school_id AND r.exam_id=NEW.exam_id AND r.kind='result' AND r.status='pending')
 BEGIN SELECT RAISE(ABORT,'constraint failed: result is waiting for review'); END;

CREATE TRIGGER marks_in_review_update BEFORE UPDATE ON marks WHEN EXISTS(SELECT 1 FROM exam_subjects es JOIN academic_request_status r ON r.school_id=es.school_id AND r.exam_id=es.exam_id WHERE es.school_id=NEW.school_id AND es.id=NEW.subject_id AND r.kind='result' AND r.status='pending')
 BEGIN SELECT RAISE(ABORT,'constraint failed: result is waiting for review'); END;

CREATE TRIGGER exam_subjects_in_review_update BEFORE UPDATE ON exam_subjects WHEN EXISTS(SELECT 1 FROM academic_request_status r WHERE r.school_id=NEW.school_id AND r.exam_id=NEW.exam_id AND r.kind='result' AND r.status='pending')
 BEGIN SELECT RAISE(ABORT,'constraint failed: result is waiting for review'); END;

CREATE TRIGGER marks_in_review_delete BEFORE DELETE ON marks WHEN EXISTS(SELECT 1 FROM exam_subjects es JOIN academic_request_status r ON r.school_id=es.school_id AND r.exam_id=es.exam_id WHERE es.school_id=OLD.school_id AND es.id=OLD.subject_id AND r.kind='result' AND r.status='pending')
 BEGIN SELECT RAISE(ABORT,'constraint failed: result is waiting for review'); END;

CREATE TRIGGER exam_subjects_in_review_delete BEFORE DELETE ON exam_subjects WHEN EXISTS(SELECT 1 FROM academic_request_status r WHERE r.school_id=OLD.school_id AND r.exam_id=OLD.exam_id AND r.kind='result' AND r.status='pending')
 BEGIN SELECT RAISE(ABORT,'constraint failed: result is waiting for review'); END;

CREATE TRIGGER exams_in_review BEFORE UPDATE ON exams WHEN EXISTS(SELECT 1 FROM academic_request_status r WHERE r.school_id=OLD.school_id AND r.exam_id=OLD.id AND r.kind='result' AND r.status='pending')
 BEGIN SELECT RAISE(ABORT,'constraint failed: result is waiting for review'); END;

CREATE TRIGGER attendance_locked_insert BEFORE INSERT ON attendance WHEN NEW.day<date('now','+5 hours','-3 days')
 AND NOT EXISTS(SELECT 1 FROM academic_attendance_items i JOIN academic_decisions d ON d.request_id=i.request_id AND d.decision='approved' WHERE i.school_id=NEW.school_id AND i.student_id=NEW.student_id AND i.day=NEW.day AND i.new_status=NEW.status AND d.decided_by=NEW.marked_by AND d.decided_at=NEW.updated_at)
 BEGIN SELECT RAISE(ABORT,'constraint failed: attendance date is locked'); END;

CREATE TRIGGER attendance_locked_update BEFORE UPDATE ON attendance WHEN NEW.day<date('now','+5 hours','-3 days')
 AND NOT EXISTS(SELECT 1 FROM academic_attendance_items i JOIN academic_decisions d ON d.request_id=i.request_id AND d.decision='approved' WHERE i.school_id=NEW.school_id AND i.student_id=NEW.student_id AND i.day=NEW.day AND i.new_status=NEW.status AND d.decided_by=NEW.marked_by AND d.decided_at=NEW.updated_at)
 BEGIN SELECT RAISE(ABORT,'constraint failed: attendance date is locked'); END;

CREATE TRIGGER academic_requests_no_update BEFORE UPDATE ON academic_requests BEGIN SELECT RAISE(ABORT,'constraint failed: academic record is immutable'); END;

CREATE TRIGGER academic_requests_no_delete BEFORE DELETE ON academic_requests BEGIN SELECT RAISE(ABORT,'constraint failed: academic record is immutable'); END;

CREATE TRIGGER academic_attendance_items_no_update BEFORE UPDATE ON academic_attendance_items BEGIN SELECT RAISE(ABORT,'constraint failed: academic record is immutable'); END;

CREATE TRIGGER academic_attendance_items_no_delete BEFORE DELETE ON academic_attendance_items BEGIN SELECT RAISE(ABORT,'constraint failed: academic record is immutable'); END;

CREATE TRIGGER academic_decisions_no_update BEFORE UPDATE ON academic_decisions BEGIN SELECT RAISE(ABORT,'constraint failed: academic record is immutable'); END;

CREATE TRIGGER academic_decisions_no_delete BEFORE DELETE ON academic_decisions BEGIN SELECT RAISE(ABORT,'constraint failed: academic record is immutable'); END;
