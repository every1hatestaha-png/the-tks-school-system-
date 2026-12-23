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
