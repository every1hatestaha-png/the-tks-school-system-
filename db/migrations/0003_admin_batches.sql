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
