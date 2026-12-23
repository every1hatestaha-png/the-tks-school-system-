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
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS timetable_scope ON school_timetable(school_id,weekday,class_id,teacher_id);
--> statement-breakpoint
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
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS homework_scope ON school_homework(school_id,class_id,due_on);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS demo_academic_seed (
 school_id TEXT PRIMARY KEY REFERENCES schools(id)
);
