-- A small photo for the ID card, and the certificates the school has given.
CREATE TABLE student_photos(
 student_id TEXT PRIMARY KEY,school_id TEXT NOT NULL,
 image TEXT NOT NULL CHECK(length(image) BETWEEN 200 AND 90000 AND image GLOB 'data:image/jpeg;base64,/9j/*'),
 updated_at TEXT NOT NULL,
 FOREIGN KEY(school_id,student_id) REFERENCES students(school_id,id)
);

-- details keeps the words as they were on the day, so a copy printed later is the same paper.
CREATE TABLE student_certificates(
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL,student_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN('leaving','character')),
 year TEXT NOT NULL CHECK(year GLOB '[0-9][0-9][0-9][0-9]'),serial INTEGER NOT NULL CHECK(serial>0),
 issued_on TEXT NOT NULL,details TEXT NOT NULL CHECK(json_valid(details)),
 created_by TEXT NOT NULL,created_at TEXT NOT NULL,
 cancelled_by TEXT,cancelled_at TEXT,cancel_reason TEXT,
 CHECK((cancelled_at IS NULL)=(cancelled_by IS NULL) AND (cancelled_at IS NULL)=(cancel_reason IS NULL)),
 UNIQUE(school_id,kind,year,serial),
 FOREIGN KEY(school_id,student_id) REFERENCES students(school_id,id),FOREIGN KEY(school_id,created_by) REFERENCES users(school_id,id),FOREIGN KEY(school_id,cancelled_by) REFERENCES users(school_id,id)
);

CREATE UNIQUE INDEX student_certificates_one ON student_certificates(school_id,student_id,kind) WHERE cancelled_at IS NULL;

CREATE INDEX student_certificates_recent ON student_certificates(school_id,created_at);

CREATE TRIGGER student_certificates_left BEFORE INSERT ON student_certificates
 WHEN NEW.kind='leaving' AND NOT EXISTS(SELECT 1 FROM students s WHERE s.school_id=NEW.school_id AND s.id=NEW.student_id AND s.status='inactive')
 BEGIN SELECT RAISE(ABORT,'constraint failed: the student has not left the school'); END;

CREATE TRIGGER student_certificates_cancel_only BEFORE UPDATE ON student_certificates
 WHEN OLD.cancelled_at IS NOT NULL OR NEW.cancelled_at IS NULL OR NEW.id<>OLD.id OR NEW.school_id<>OLD.school_id OR NEW.student_id<>OLD.student_id OR NEW.kind<>OLD.kind OR NEW.year<>OLD.year OR NEW.serial<>OLD.serial OR NEW.issued_on<>OLD.issued_on OR NEW.details<>OLD.details OR NEW.created_by<>OLD.created_by OR NEW.created_at<>OLD.created_at
 BEGIN SELECT RAISE(ABORT,'constraint failed: a certificate can only be cancelled'); END;

CREATE TRIGGER student_certificates_no_delete BEFORE DELETE ON student_certificates BEGIN SELECT RAISE(ABORT,'constraint failed: certificates are kept'); END;
