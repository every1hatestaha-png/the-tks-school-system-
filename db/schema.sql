PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS schools (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, campus TEXT NOT NULL, session TEXT NOT NULL, demo INTEGER NOT NULL DEFAULT 1 CHECK(demo IN(0,1))
);
CREATE TABLE IF NOT EXISTS classes (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL REFERENCES schools(id), grade TEXT NOT NULL, section TEXT NOT NULL, room TEXT NOT NULL,
 capacity INTEGER NOT NULL CHECK(capacity>0), monthly_fee INTEGER NOT NULL CHECK(monthly_fee>=0),
 UNIQUE(school_id,id), UNIQUE(school_id,grade,section)
);
CREATE TABLE IF NOT EXISTS students (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL REFERENCES schools(id), class_id TEXT NOT NULL, admission_no TEXT NOT NULL,
 name TEXT NOT NULL, guardian TEXT NOT NULL, roll TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN('active','inactive')),
 concession INTEGER NOT NULL DEFAULT 0 CHECK(concession>=0), admitted TEXT NOT NULL,
 UNIQUE(school_id,id), UNIQUE(school_id,admission_no), UNIQUE(school_id,class_id,roll),
 FOREIGN KEY(school_id,class_id) REFERENCES classes(school_id,id)
);
CREATE TABLE IF NOT EXISTS users (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL REFERENCES schools(id), email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN('admin','accountant','teacher','student','parent')), password_hash TEXT NOT NULL,
 student_id TEXT, active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)),
 UNIQUE(school_id,id), FOREIGN KEY(school_id,student_id) REFERENCES students(school_id,id),
 CHECK((role IN('student','parent') AND student_id IS NOT NULL) OR (role NOT IN('student','parent') AND student_id IS NULL))
);
CREATE TABLE IF NOT EXISTS teacher_classes (
 school_id TEXT NOT NULL, user_id TEXT NOT NULL, class_id TEXT NOT NULL,
 PRIMARY KEY(school_id,user_id,class_id),
 FOREIGN KEY(school_id,user_id) REFERENCES users(school_id,id),
 FOREIGN KEY(school_id,class_id) REFERENCES classes(school_id,id)
);
CREATE TABLE IF NOT EXISTS sessions (
 token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS attendance (
 school_id TEXT NOT NULL, student_id TEXT NOT NULL, day TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN('Present','Absent','Late','Leave')),
 source TEXT NOT NULL CHECK(source IN('Manual','CSV')), marked_by TEXT NOT NULL, updated_at TEXT NOT NULL,
 PRIMARY KEY(school_id,student_id,day),
 FOREIGN KEY(school_id,student_id) REFERENCES students(school_id,id),
 FOREIGN KEY(school_id,marked_by) REFERENCES users(school_id,id)
);
CREATE TABLE IF NOT EXISTS challans (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL, student_id TEXT NOT NULL, class_id TEXT NOT NULL,
 number TEXT NOT NULL, month TEXT NOT NULL, due_date TEXT NOT NULL, gross INTEGER NOT NULL CHECK(gross>=0),
 concession INTEGER NOT NULL CHECK(concession>=0 AND concession<=gross),
 created_at TEXT NOT NULL, UNIQUE(school_id,id), UNIQUE(school_id,number), UNIQUE(school_id,student_id,month),
 FOREIGN KEY(school_id,student_id) REFERENCES students(school_id,id),
 FOREIGN KEY(school_id,class_id) REFERENCES classes(school_id,id)
);
CREATE TABLE IF NOT EXISTS payments (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL, challan_id TEXT NOT NULL, receipt_no TEXT NOT NULL,
 amount INTEGER NOT NULL CHECK(amount>0), paid_on TEXT NOT NULL, method TEXT NOT NULL CHECK(method IN('Cash','Bank transfer','Cheque','Other')),
 reference TEXT NOT NULL, collected_by TEXT NOT NULL, created_at TEXT NOT NULL,
 UNIQUE(school_id,receipt_no), FOREIGN KEY(school_id,challan_id) REFERENCES challans(school_id,id),
 FOREIGN KEY(school_id,collected_by) REFERENCES users(school_id,id)
);
CREATE INDEX IF NOT EXISTS payment_challan ON payments(school_id,challan_id);
CREATE TABLE IF NOT EXISTS exams (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL, class_id TEXT NOT NULL, name TEXT NOT NULL, term TEXT NOT NULL, date TEXT NOT NULL, published INTEGER NOT NULL DEFAULT 0 CHECK(published IN(0,1)),
 UNIQUE(school_id,id), FOREIGN KEY(school_id,class_id) REFERENCES classes(school_id,id)
);
CREATE TABLE IF NOT EXISTS exam_subjects (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL, exam_id TEXT NOT NULL, name TEXT NOT NULL, total INTEGER NOT NULL CHECK(total>0),
 UNIQUE(school_id,id), UNIQUE(school_id,exam_id,name), FOREIGN KEY(school_id,exam_id) REFERENCES exams(school_id,id)
);
CREATE TABLE IF NOT EXISTS marks (
 school_id TEXT NOT NULL, subject_id TEXT NOT NULL, student_id TEXT NOT NULL, obtained INTEGER NOT NULL CHECK(obtained>=0),
 PRIMARY KEY(school_id,subject_id,student_id),
 FOREIGN KEY(school_id,subject_id) REFERENCES exam_subjects(school_id,id),
 FOREIGN KEY(school_id,student_id) REFERENCES students(school_id,id)
);
CREATE TABLE IF NOT EXISTS audit (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL REFERENCES schools(id), actor_id TEXT NOT NULL, event TEXT NOT NULL, entity_id TEXT NOT NULL, created_at TEXT NOT NULL,
 FOREIGN KEY(school_id,actor_id) REFERENCES users(school_id,id)
);
CREATE INDEX IF NOT EXISTS student_class ON students(school_id,class_id);
CREATE INDEX IF NOT EXISTS challan_month ON challans(school_id,month);

-- Academic operations; applied as a separate schema migration in hosted staging.
CREATE TABLE IF NOT EXISTS school_timetable (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL REFERENCES schools(id),
 class_id TEXT NOT NULL, teacher_id TEXT NOT NULL, subject TEXT NOT NULL,
 weekday INTEGER NOT NULL CHECK(weekday BETWEEN 1 AND 6),
 start_min INTEGER NOT NULL CHECK(start_min BETWEEN 0 AND 1439),
 end_min INTEGER NOT NULL CHECK(end_min BETWEEN 1 AND 1440 AND end_min>start_min),
 room TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),
 created_at TEXT NOT NULL,
 UNIQUE(school_id,id),
 FOREIGN KEY(school_id,class_id) REFERENCES classes(school_id,id),
 FOREIGN KEY(school_id,teacher_id) REFERENCES users(school_id,id)
);
CREATE INDEX IF NOT EXISTS timetable_scope ON school_timetable(school_id,weekday,class_id,teacher_id);
CREATE TABLE IF NOT EXISTS school_homework (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL REFERENCES schools(id),
 class_id TEXT NOT NULL, author_id TEXT NOT NULL, subject TEXT NOT NULL,
 title TEXT NOT NULL, instructions TEXT NOT NULL, due_on TEXT NOT NULL,
 archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 UNIQUE(school_id,id),
 FOREIGN KEY(school_id,class_id) REFERENCES classes(school_id,id),
 FOREIGN KEY(school_id,author_id) REFERENCES users(school_id,id)
);
CREATE INDEX IF NOT EXISTS homework_scope ON school_homework(school_id,class_id,due_on);
CREATE TABLE IF NOT EXISTS demo_academic_seed (
 school_id TEXT PRIMARY KEY REFERENCES schools(id)
);

-- Administrative lifecycle and staff directory.
CREATE TABLE IF NOT EXISTS student_lifecycle_events (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL REFERENCES schools(id), student_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN('transfer','promotion','withdrawal','reactivation')),
 from_class_id TEXT NOT NULL, to_class_id TEXT NOT NULL, from_roll TEXT NOT NULL, to_roll TEXT NOT NULL,
 from_status TEXT NOT NULL CHECK(from_status IN('active','inactive')), to_status TEXT NOT NULL CHECK(to_status IN('active','inactive')),
 effective_on TEXT NOT NULL, reason TEXT NOT NULL, actor_id TEXT NOT NULL, created_at TEXT NOT NULL,
 UNIQUE(school_id,student_id,effective_on),
 FOREIGN KEY(school_id,student_id) REFERENCES students(school_id,id),
 FOREIGN KEY(school_id,from_class_id) REFERENCES classes(school_id,id),
 FOREIGN KEY(school_id,to_class_id) REFERENCES classes(school_id,id),
 FOREIGN KEY(school_id,actor_id) REFERENCES users(school_id,id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS lifecycle_student_date ON student_lifecycle_events(school_id,student_id,effective_on);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS staff_profiles (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL REFERENCES schools(id), staff_no TEXT NOT NULL, name TEXT NOT NULL,
 designation TEXT NOT NULL, department TEXT NOT NULL, joined_on TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN('active','inactive')),
 user_id TEXT, updated_at TEXT NOT NULL,
 UNIQUE(school_id,staff_no), UNIQUE(school_id,user_id),
 FOREIGN KEY(school_id,user_id) REFERENCES users(school_id,id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS staff_school_status ON staff_profiles(school_id,status);

-- Validated batch operations and account onboarding.
CREATE TABLE IF NOT EXISTS admin_batch_runs (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL REFERENCES schools(id),
 kind TEXT NOT NULL CHECK(kind IN('admissions','promotion','rollover')),
 from_session TEXT NOT NULL, to_session TEXT NOT NULL, effective_on TEXT NOT NULL,
 item_count INTEGER NOT NULL CHECK(item_count>0), actor_id TEXT NOT NULL, created_at TEXT NOT NULL,
 UNIQUE(school_id,id), FOREIGN KEY(school_id,actor_id) REFERENCES users(school_id,id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS admin_batch_items (
 school_id TEXT NOT NULL, run_id TEXT NOT NULL, student_id TEXT NOT NULL,
 outcome TEXT NOT NULL CHECK(outcome IN('admit','promote','retain','graduate')),
 from_class_id TEXT, from_roll TEXT, to_class_id TEXT NOT NULL, to_roll TEXT NOT NULL,
 PRIMARY KEY(school_id,run_id,student_id),
 FOREIGN KEY(school_id,run_id) REFERENCES admin_batch_runs(school_id,id),
 FOREIGN KEY(school_id,student_id) REFERENCES students(school_id,id),
 FOREIGN KEY(school_id,from_class_id) REFERENCES classes(school_id,id),
 FOREIGN KEY(school_id,to_class_id) REFERENCES classes(school_id,id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS admin_one_rollover ON admin_batch_runs(school_id,from_session) WHERE kind='rollover';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS admin_one_rollover_day ON admin_batch_runs(school_id,effective_on) WHERE kind='rollover';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS account_onboarding (
 school_id TEXT NOT NULL, user_id TEXT NOT NULL, requires_change INTEGER NOT NULL CHECK(requires_change IN(0,1)),
 PRIMARY KEY(school_id,user_id),
 FOREIGN KEY(school_id,user_id) REFERENCES users(school_id,id)
);
