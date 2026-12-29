-- Baseline of the live staging schema at release 0.30.0, read from D1 on 2026-12-29.
-- For NEW empty databases only. Never apply this to the existing staging database.

CREATE TABLE account_onboarding (
 school_id TEXT NOT NULL, user_id TEXT NOT NULL, requires_change INTEGER NOT NULL CHECK(requires_change IN(0,1)),
 PRIMARY KEY(school_id,user_id),
 FOREIGN KEY(school_id,user_id) REFERENCES users(school_id,id)
);

CREATE TABLE admin_batch_items (
 school_id TEXT NOT NULL, run_id TEXT NOT NULL, student_id TEXT NOT NULL,
 outcome TEXT NOT NULL CHECK(outcome IN('admit','promote','retain','graduate')),
 from_class_id TEXT, from_roll TEXT, to_class_id TEXT NOT NULL, to_roll TEXT NOT NULL,
 PRIMARY KEY(school_id,run_id,student_id),
 FOREIGN KEY(school_id,run_id) REFERENCES admin_batch_runs(school_id,id),
 FOREIGN KEY(school_id,student_id) REFERENCES students(school_id,id),
 FOREIGN KEY(school_id,from_class_id) REFERENCES classes(school_id,id),
 FOREIGN KEY(school_id,to_class_id) REFERENCES classes(school_id,id)
);

CREATE TABLE admin_batch_runs (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL REFERENCES schools(id),
 kind TEXT NOT NULL CHECK(kind IN('admissions','promotion','rollover')),
 from_session TEXT NOT NULL, to_session TEXT NOT NULL, effective_on TEXT NOT NULL,
 item_count INTEGER NOT NULL CHECK(item_count>0), actor_id TEXT NOT NULL, created_at TEXT NOT NULL,
 UNIQUE(school_id,id), FOREIGN KEY(school_id,actor_id) REFERENCES users(school_id,id)
);

CREATE TABLE attendance (
 school_id TEXT NOT NULL, student_id TEXT NOT NULL, day TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN('Present','Absent','Late','Leave')),
 source TEXT NOT NULL CHECK(source IN('Manual','CSV')), marked_by TEXT NOT NULL, updated_at TEXT NOT NULL,
 PRIMARY KEY(school_id,student_id,day),
 FOREIGN KEY(school_id,student_id) REFERENCES students(school_id,id),
 FOREIGN KEY(school_id,marked_by) REFERENCES users(school_id,id)
);

CREATE TABLE attendance_revisions (
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL,student_id TEXT NOT NULL,day TEXT NOT NULL,
 prior_status TEXT CHECK(prior_status IS NULL OR prior_status IN('Present','Absent','Late','Leave')),
 new_status TEXT NOT NULL CHECK(new_status IN('Present','Absent','Late','Leave')),
 actor_id TEXT NOT NULL,recorded_at TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN('Baseline','Recorded','Corrected')),
 FOREIGN KEY(school_id,student_id) REFERENCES students(school_id,id),
 FOREIGN KEY(school_id,actor_id) REFERENCES users(school_id,id)
);

CREATE TABLE audit (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL REFERENCES schools(id), actor_id TEXT NOT NULL, event TEXT NOT NULL, entity_id TEXT NOT NULL, created_at TEXT NOT NULL,
 FOREIGN KEY(school_id,actor_id) REFERENCES users(school_id,id)
);

CREATE TABLE auth_rate_limits (bucket TEXT PRIMARY KEY, window_start INTEGER NOT NULL, attempts INTEGER NOT NULL CHECK(attempts>0));

CREATE TABLE auth_write_checks (
 token_hash TEXT NOT NULL CHECK(length(token_hash)=64),user_id TEXT NOT NULL,school_id TEXT NOT NULL,role TEXT NOT NULL,student_id TEXT
);

CREATE TABLE challans (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL, student_id TEXT NOT NULL, class_id TEXT NOT NULL,
 number TEXT NOT NULL, month TEXT NOT NULL, due_date TEXT NOT NULL, gross INTEGER NOT NULL CHECK(gross>=0),
 concession INTEGER NOT NULL CHECK(concession>=0 AND concession<=gross),
 created_at TEXT NOT NULL, UNIQUE(school_id,id), UNIQUE(school_id,number), UNIQUE(school_id,student_id,month),
 FOREIGN KEY(school_id,student_id) REFERENCES students(school_id,id),
 FOREIGN KEY(school_id,class_id) REFERENCES classes(school_id,id)
);

CREATE TABLE classes (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL REFERENCES schools(id), grade TEXT NOT NULL, section TEXT NOT NULL, room TEXT NOT NULL,
 capacity INTEGER NOT NULL CHECK(capacity>0), monthly_fee INTEGER NOT NULL CHECK(monthly_fee>=0),
 UNIQUE(school_id,id), UNIQUE(school_id,grade,section)
);

CREATE TABLE comm_acknowledgements(
 school_id TEXT NOT NULL,message_id TEXT NOT NULL,user_id TEXT NOT NULL,created_at TEXT NOT NULL,
 PRIMARY KEY(school_id,message_id,user_id),FOREIGN KEY(school_id,message_id,user_id) REFERENCES comm_reads(school_id,message_id,user_id)
);

CREATE TABLE comm_case_closures(
 school_id TEXT NOT NULL,case_id TEXT NOT NULL,actor_id TEXT NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),created_at TEXT NOT NULL,
 PRIMARY KEY(school_id,case_id),FOREIGN KEY(school_id,case_id) REFERENCES comm_cases(school_id,id),FOREIGN KEY(school_id,actor_id) REFERENCES users(school_id,id)
);

CREATE TABLE comm_case_posts(
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL,case_id TEXT NOT NULL,request_key TEXT NOT NULL,actor_id TEXT NOT NULL,
 body TEXT NOT NULL CHECK(length(trim(body)) BETWEEN 3 AND 1500),created_at TEXT NOT NULL,
 UNIQUE(school_id,id),UNIQUE(school_id,request_key),FOREIGN KEY(school_id,case_id) REFERENCES comm_cases(school_id,id),FOREIGN KEY(school_id,actor_id) REFERENCES users(school_id,id)
);

CREATE TABLE comm_cases(
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL,request_key TEXT NOT NULL,parent_id TEXT NOT NULL,student_id TEXT NOT NULL,
 topic TEXT NOT NULL CHECK(topic IN('Academic','Attendance','Fees','General')),subject TEXT NOT NULL CHECK(length(trim(subject)) BETWEEN 3 AND 120),
 body TEXT NOT NULL CHECK(length(trim(body)) BETWEEN 3 AND 1500),created_at TEXT NOT NULL,
 UNIQUE(school_id,id),UNIQUE(school_id,request_key),FOREIGN KEY(school_id,parent_id) REFERENCES users(school_id,id),FOREIGN KEY(school_id,student_id) REFERENCES students(school_id,id)
);

CREATE TABLE comm_decisions(
 school_id TEXT NOT NULL,message_id TEXT NOT NULL,decision TEXT NOT NULL CHECK(decision IN('published','rejected','withdrawn')),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),actor_id TEXT NOT NULL,created_at TEXT NOT NULL,
 PRIMARY KEY(school_id,message_id),FOREIGN KEY(school_id,message_id) REFERENCES comm_messages(school_id,id),FOREIGN KEY(school_id,actor_id) REFERENCES users(school_id,id)
);

CREATE TABLE comm_dispatch_seals(
 school_id TEXT NOT NULL,message_id TEXT NOT NULL,recipient_count INTEGER NOT NULL CHECK(recipient_count BETWEEN 1 AND 2000),
 PRIMARY KEY(school_id,message_id),FOREIGN KEY(school_id,message_id) REFERENCES comm_messages(school_id,id)
);

CREATE TABLE comm_messages(
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL REFERENCES schools(id),request_key TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN('notice','attendance','fee','result')),
 audience TEXT NOT NULL CHECK(audience IN('families','staff','class','guardian')),
 class_id TEXT,student_id TEXT,source_id TEXT,source_period TEXT,source_state TEXT,
 title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 3 AND 120),
 body TEXT NOT NULL CHECK(length(trim(body)) BETWEEN 3 AND 1500),
 ack_required INTEGER NOT NULL CHECK(ack_required IN(0,1)),created_by TEXT NOT NULL,created_at TEXT NOT NULL,
 UNIQUE(school_id,id),UNIQUE(school_id,request_key),
 FOREIGN KEY(school_id,created_by) REFERENCES users(school_id,id),FOREIGN KEY(school_id,class_id) REFERENCES classes(school_id,id),FOREIGN KEY(school_id,student_id) REFERENCES students(school_id,id),
 CHECK((audience IN('families','staff') AND class_id IS NULL AND student_id IS NULL) OR (audience='class' AND class_id IS NOT NULL AND student_id IS NULL) OR (audience='guardian' AND class_id IS NOT NULL AND student_id IS NOT NULL)),
 CHECK((kind='notice' AND source_id IS NULL AND source_period IS NULL AND source_state IS NULL) OR (kind<>'notice' AND source_id IS NOT NULL AND source_period IS NOT NULL))
);

CREATE TABLE comm_reads(
 school_id TEXT NOT NULL,message_id TEXT NOT NULL,user_id TEXT NOT NULL,created_at TEXT NOT NULL,
 PRIMARY KEY(school_id,message_id,user_id),FOREIGN KEY(school_id,message_id,user_id) REFERENCES comm_recipients(school_id,message_id,user_id)
);

CREATE TABLE comm_recipients(
 school_id TEXT NOT NULL,message_id TEXT NOT NULL,user_id TEXT NOT NULL,role TEXT NOT NULL,
 student_id TEXT,class_id TEXT,delivered_at TEXT NOT NULL,PRIMARY KEY(school_id,message_id,user_id),
 FOREIGN KEY(school_id,message_id) REFERENCES comm_messages(school_id,id),FOREIGN KEY(school_id,user_id) REFERENCES users(school_id,id),
 FOREIGN KEY(school_id,student_id) REFERENCES students(school_id,id),FOREIGN KEY(school_id,class_id) REFERENCES classes(school_id,id),
 CHECK(role IN('admin','accountant','teacher','parent','student')),
 CHECK((role IN('parent','student') AND student_id IS NOT NULL AND class_id IS NOT NULL) OR (role IN('admin','accountant','teacher') AND student_id IS NULL AND class_id IS NULL))
);

CREATE TABLE comm_retractions(
 school_id TEXT NOT NULL,message_id TEXT NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),
 actor_id TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(school_id,message_id),
 FOREIGN KEY(school_id,message_id) REFERENCES comm_messages(school_id,id),FOREIGN KEY(school_id,actor_id) REFERENCES users(school_id,id)
);

CREATE TABLE demo_academic_seed (
 school_id TEXT PRIMARY KEY REFERENCES schools(id)
);

CREATE TABLE exam_subjects (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL, exam_id TEXT NOT NULL, name TEXT NOT NULL, total INTEGER NOT NULL CHECK(total>0),
 UNIQUE(school_id,id), UNIQUE(school_id,exam_id,name), FOREIGN KEY(school_id,exam_id) REFERENCES exams(school_id,id)
);

CREATE TABLE exams (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL, class_id TEXT NOT NULL, name TEXT NOT NULL, term TEXT NOT NULL, date TEXT NOT NULL, published INTEGER NOT NULL DEFAULT 0 CHECK(published IN(0,1)),
 UNIQUE(school_id,id), FOREIGN KEY(school_id,class_id) REFERENCES classes(school_id,id)
);

CREATE TABLE finance_approval_decisions(
 school_id TEXT NOT NULL,request_id TEXT NOT NULL,decision TEXT NOT NULL CHECK(decision IN('approved','rejected')),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),decided_by TEXT NOT NULL,decided_at TEXT NOT NULL,
 PRIMARY KEY(school_id,request_id),FOREIGN KEY(school_id,request_id) REFERENCES finance_approval_requests(school_id,id),
 FOREIGN KEY(school_id,decided_by) REFERENCES users(school_id,id));

CREATE TABLE finance_approval_requests(
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL,request_key TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN('voucher','receipt_reverse','voucher_reverse','period_close','fee_credit','fee_debit','bank_finalize')),
 payload TEXT NOT NULL CHECK(json_valid(payload)),created_by TEXT NOT NULL,created_at TEXT NOT NULL,
 UNIQUE(school_id,id),UNIQUE(school_id,request_key),FOREIGN KEY(school_id,created_by) REFERENCES users(school_id,id));

CREATE TABLE finance_bank_deferred(school_id TEXT NOT NULL,statement_id TEXT NOT NULL,event_id TEXT NOT NULL,amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount<>0),reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),created_by TEXT NOT NULL,created_at TEXT NOT NULL,
 PRIMARY KEY(school_id,statement_id,event_id),FOREIGN KEY(school_id,statement_id) REFERENCES finance_bank_statements(school_id,id),FOREIGN KEY(school_id,created_by) REFERENCES users(school_id,id));

CREATE TABLE finance_bank_lines(id TEXT PRIMARY KEY,school_id TEXT NOT NULL,statement_id TEXT NOT NULL,entry_on TEXT NOT NULL,amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount<>0),reference TEXT NOT NULL,UNIQUE(school_id,id),FOREIGN KEY(school_id,statement_id) REFERENCES finance_bank_statements(school_id,id));

CREATE TABLE finance_bank_matches(school_id TEXT NOT NULL,line_id TEXT NOT NULL,event_id TEXT NOT NULL,matched_by TEXT NOT NULL,matched_at TEXT NOT NULL,PRIMARY KEY(school_id,line_id),FOREIGN KEY(school_id,line_id) REFERENCES finance_bank_lines(school_id,id),FOREIGN KEY(school_id,matched_by) REFERENCES users(school_id,id));

CREATE TABLE finance_bank_resolutions(school_id TEXT NOT NULL,statement_id TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN('finalized','void')),actor_id TEXT NOT NULL,reason TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(school_id,statement_id),FOREIGN KEY(school_id,statement_id) REFERENCES finance_bank_statements(school_id,id),FOREIGN KEY(school_id,actor_id) REFERENCES users(school_id,id));

CREATE TABLE finance_bank_statements(id TEXT PRIMARY KEY,school_id TEXT NOT NULL,month TEXT NOT NULL,opening INTEGER NOT NULL,closing INTEGER NOT NULL,reference TEXT NOT NULL,created_by TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(school_id,id),FOREIGN KEY(school_id,created_by) REFERENCES users(school_id,id));

CREATE TABLE finance_control_policy (school_id TEXT PRIMARY KEY REFERENCES schools(id));

CREATE TABLE finance_fee_adjustments(
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL,challan_id TEXT NOT NULL,document_no TEXT NOT NULL,posted_on TEXT NOT NULL,amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount<>0 AND abs(amount)<=100000000),reason TEXT NOT NULL,actor_id TEXT NOT NULL,created_at TEXT NOT NULL,
 UNIQUE(school_id,document_no),FOREIGN KEY(school_id,challan_id) REFERENCES challans(school_id,id),FOREIGN KEY(school_id,actor_id) REFERENCES users(school_id,id));

CREATE TABLE finance_operations (
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL REFERENCES schools(id),kind TEXT NOT NULL CHECK(kind IN('salary_accrue','supplier_bill','obligation_pay','obligation_credit','obligation_debit','advance_receive','advance_apply','advance_refund','fee_refund')),
 target_id TEXT NOT NULL,related_id TEXT NOT NULL,period TEXT NOT NULL,posted_on TEXT NOT NULL,amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount BETWEEN 1 AND 100000000),
 account TEXT NOT NULL,reference TEXT NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),actor_id TEXT NOT NULL,created_at TEXT NOT NULL,
 UNIQUE(school_id,id),FOREIGN KEY(school_id,actor_id) REFERENCES users(school_id,id));

CREATE TABLE finance_payment_reversals (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL, payment_id TEXT NOT NULL,
 reversal_no TEXT NOT NULL, reversed_on TEXT NOT NULL, reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),
 reversed_by TEXT NOT NULL, created_at TEXT NOT NULL,
 UNIQUE(school_id,payment_id), UNIQUE(school_id,reversal_no),
 FOREIGN KEY(school_id,payment_id) REFERENCES payments(school_id,id),
 FOREIGN KEY(school_id,reversed_by) REFERENCES users(school_id,id)
);

CREATE TABLE finance_period_closures (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL REFERENCES schools(id), closed_through TEXT NOT NULL,
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300), closed_by TEXT NOT NULL, created_at TEXT NOT NULL,
 UNIQUE(school_id,closed_through), FOREIGN KEY(school_id,closed_by) REFERENCES users(school_id,id)
);

CREATE TABLE finance_suppliers (
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL REFERENCES schools(id),code TEXT NOT NULL COLLATE NOCASE,name TEXT NOT NULL,created_by TEXT NOT NULL,created_at TEXT NOT NULL,
 UNIQUE(school_id,id),UNIQUE(school_id,code),FOREIGN KEY(school_id,created_by) REFERENCES users(school_id,id));

CREATE TABLE finance_voucher_reversals (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL, voucher_id TEXT NOT NULL,
 reversal_no TEXT NOT NULL, reversed_on TEXT NOT NULL, reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),
 reversed_by TEXT NOT NULL, created_at TEXT NOT NULL,
 UNIQUE(school_id,voucher_id), UNIQUE(school_id,reversal_no),
 FOREIGN KEY(school_id,voucher_id) REFERENCES finance_vouchers(school_id,id),
 FOREIGN KEY(school_id,reversed_by) REFERENCES users(school_id,id)
);

CREATE TABLE finance_vouchers (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL REFERENCES schools(id),
 request_id TEXT NOT NULL, voucher_no TEXT NOT NULL, posted_on TEXT NOT NULL,
 debit_account TEXT NOT NULL CHECK(debit_account IN ('cash','bank','clearing','other-assets','equipment','payables','equity','other-income','salary','rent','utilities','supplies','maintenance','other-expense')),
 credit_account TEXT NOT NULL CHECK(credit_account IN ('cash','bank','clearing','other-assets','equipment','payables','equity','other-income','salary','rent','utilities','supplies','maintenance','other-expense')),
 amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount BETWEEN 1 AND 100000000),
 description TEXT NOT NULL CHECK(length(trim(description)) BETWEEN 3 AND 300),
 reference TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL,
 CHECK(debit_account<>credit_account),
 UNIQUE(school_id,id), UNIQUE(school_id,request_id), UNIQUE(school_id,voucher_no),
 FOREIGN KEY(school_id,created_by) REFERENCES users(school_id,id)
);

CREATE TABLE hr_attendance_events(
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL,staff_id TEXT NOT NULL,day TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN('Present','Late','Absent')),prior_id TEXT,request_key TEXT NOT NULL,
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),actor_id TEXT NOT NULL,created_at TEXT NOT NULL,
 UNIQUE(school_id,id),UNIQUE(school_id,request_key),
 FOREIGN KEY(school_id,staff_id) REFERENCES staff_profiles(school_id,id),FOREIGN KEY(school_id,actor_id) REFERENCES users(school_id,id),
 FOREIGN KEY(school_id,prior_id) REFERENCES hr_attendance_events(school_id,id),
 CHECK(date(day,'+0 days') IS NOT NULL AND date(day,'+0 days')=day)
);

CREATE TABLE hr_departments(
 school_id TEXT NOT NULL REFERENCES schools(id), name TEXT NOT NULL COLLATE NOCASE CHECK(length(trim(name)) BETWEEN 1 AND 80),
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)), created_at TEXT NOT NULL,
 PRIMARY KEY(school_id,name)
);

CREATE TABLE hr_employment_history(
 seq INTEGER PRIMARY KEY AUTOINCREMENT, school_id TEXT NOT NULL,staff_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN('baseline','created','changed','archived','restored')),
 effective_on TEXT NOT NULL,recorded_at TEXT NOT NULL,staff_no TEXT NOT NULL,name TEXT NOT NULL,
 designation TEXT NOT NULL,department TEXT NOT NULL,joined_on TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN('active','inactive')),
 user_id TEXT, FOREIGN KEY(school_id,staff_id) REFERENCES staff_profiles(school_id,id),
 FOREIGN KEY(school_id,user_id) REFERENCES users(school_id,id)
);

CREATE TABLE hr_leave_cancellations(
 school_id TEXT NOT NULL,request_id TEXT NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),
 actor_id TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(school_id,request_id),
 FOREIGN KEY(school_id,request_id) REFERENCES hr_leave_requests(school_id,id),FOREIGN KEY(school_id,actor_id) REFERENCES users(school_id,id)
);

CREATE TABLE hr_leave_decisions(
 school_id TEXT NOT NULL,request_id TEXT NOT NULL,decision TEXT NOT NULL CHECK(decision IN('approved','rejected')),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),actor_id TEXT NOT NULL,created_at TEXT NOT NULL,
 PRIMARY KEY(school_id,request_id),FOREIGN KEY(school_id,request_id) REFERENCES hr_leave_requests(school_id,id),FOREIGN KEY(school_id,actor_id) REFERENCES users(school_id,id)
);

CREATE TABLE hr_leave_requests(
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL,staff_id TEXT NOT NULL,request_key TEXT NOT NULL,
 start_on TEXT NOT NULL,end_on TEXT NOT NULL,category TEXT NOT NULL CHECK(category IN('Annual','Personal','Unpaid','Other')),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),created_by TEXT NOT NULL,created_at TEXT NOT NULL,
 UNIQUE(school_id,id),UNIQUE(school_id,request_key),FOREIGN KEY(school_id,staff_id) REFERENCES staff_profiles(school_id,id),
 FOREIGN KEY(school_id,created_by) REFERENCES users(school_id,id),
 CHECK(date(start_on,'+0 days') IS NOT NULL AND date(start_on,'+0 days')=start_on AND date(end_on,'+0 days') IS NOT NULL AND date(end_on,'+0 days')=end_on AND julianday(end_on)-julianday(start_on) BETWEEN 0 AND 30)
);

CREATE TABLE institution_config_decisions(
 school_id TEXT NOT NULL,version_id TEXT NOT NULL,decision TEXT NOT NULL CHECK(decision IN('approved','rejected','withdrawn')),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),actor_id TEXT NOT NULL,created_at TEXT NOT NULL,
 PRIMARY KEY(school_id,version_id),FOREIGN KEY(school_id,version_id) REFERENCES institution_config_versions(school_id,id),
 FOREIGN KEY(school_id,actor_id) REFERENCES users(school_id,id)
);

CREATE TABLE institution_config_versions(
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL REFERENCES schools(id),revision INTEGER NOT NULL CHECK(typeof(revision)='integer' AND revision>0),
 base_revision INTEGER NOT NULL CHECK(typeof(base_revision)='integer' AND base_revision>=0 AND revision=base_revision+1),
 school_session TEXT NOT NULL,request_key TEXT NOT NULL,intent TEXT NOT NULL CHECK(intent IN('draft','submitted')),
 payload TEXT NOT NULL CHECK(json_valid(payload) AND json_type(payload)='object' AND length(payload)<=24000),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),created_by TEXT NOT NULL,created_at TEXT NOT NULL,
 UNIQUE(school_id,id),UNIQUE(school_id,revision),UNIQUE(school_id,request_key),
 FOREIGN KEY(school_id,created_by) REFERENCES users(school_id,id),
 CHECK(intent='draft' OR (COALESCE(json_type(payload,'$.term_start')='text',0) AND COALESCE(json_type(payload,'$.term_end')='text',0)
   AND COALESCE(json_array_length(payload,'$.working_days') BETWEEN 1 AND 7,0)
   AND COALESCE(json_type(payload,'$.fee_due_day')='integer' AND json_extract(payload,'$.fee_due_day') BETWEEN 1 AND 28,0)))
);

CREATE TABLE inv_decisions(
 school_id TEXT NOT NULL,request_id TEXT NOT NULL,decision TEXT NOT NULL CHECK(decision IN('approved','rejected','withdrawn')),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),actor_id TEXT NOT NULL,created_at TEXT NOT NULL,
 PRIMARY KEY(school_id,request_id),FOREIGN KEY(school_id,request_id) REFERENCES inv_requests(school_id,id),FOREIGN KEY(school_id,actor_id) REFERENCES users(school_id,id)
);

CREATE TABLE inv_requests(
 id TEXT PRIMARY KEY,school_id TEXT NOT NULL REFERENCES schools(id),request_key TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN('asset_register','asset_move','asset_damage','asset_repair_start','asset_repair_done','asset_lost','asset_recover','asset_retire','stock_register','stock_receive','stock_issue','stock_adjust_up','stock_adjust_down')),
 target_id TEXT,expected_revision TEXT,code TEXT COLLATE NOCASE,name TEXT,category TEXT,unit TEXT,reorder_level INTEGER,
 location TEXT CHECK(location IN('classroom','office','store','lab','common','workshop','other')),class_id TEXT,
 quantity INTEGER NOT NULL CHECK(typeof(quantity)='integer' AND quantity BETWEEN 0 AND 1000000),
 amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount BETWEEN 0 AND 100000000),
 bill_id TEXT,event_on TEXT NOT NULL CHECK(length(event_on)=10 AND date(event_on) IS NOT NULL AND date(event_on)=event_on),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),created_by TEXT NOT NULL,created_at TEXT NOT NULL,
 UNIQUE(school_id,id),UNIQUE(school_id,request_key),
 FOREIGN KEY(school_id,created_by) REFERENCES users(school_id,id),FOREIGN KEY(school_id,class_id) REFERENCES classes(school_id,id),
 FOREIGN KEY(school_id,target_id) REFERENCES inv_requests(school_id,id),FOREIGN KEY(school_id,expected_revision) REFERENCES inv_requests(school_id,id),
 FOREIGN KEY(school_id,bill_id) REFERENCES finance_operations(school_id,id),
 CHECK((kind IN('asset_register','stock_register') AND target_id IS NULL AND expected_revision IS NULL AND code IS NOT NULL AND length(trim(code)) BETWEEN 1 AND 40 AND name IS NOT NULL AND length(trim(name)) BETWEEN 2 AND 100 AND category IS NOT NULL AND length(trim(category)) BETWEEN 2 AND 60) OR (kind NOT IN('asset_register','stock_register') AND target_id IS NOT NULL AND expected_revision IS NOT NULL AND code IS NULL AND name IS NULL AND category IS NULL)),
 CHECK((kind='stock_register' AND unit IS NOT NULL AND length(trim(unit)) BETWEEN 1 AND 24 AND reorder_level IS NOT NULL AND typeof(reorder_level)='integer' AND reorder_level BETWEEN 0 AND 1000000) OR (kind<>'stock_register' AND unit IS NULL AND reorder_level IS NULL)),
 CHECK((kind IN('asset_register','asset_move','stock_issue') AND location IS NOT NULL AND ((location='classroom' AND class_id IS NOT NULL) OR(location<>'classroom' AND class_id IS NULL))) OR (kind NOT IN('asset_register','asset_move','stock_issue') AND location IS NULL AND class_id IS NULL)),
 CHECK((kind IN('stock_receive','stock_issue','stock_adjust_up','stock_adjust_down') AND quantity>0) OR (kind NOT IN('stock_receive','stock_issue','stock_adjust_up','stock_adjust_down') AND quantity=0)),
 CHECK((kind IN('asset_register','asset_repair_done','stock_receive') AND bill_id IS NOT NULL AND amount>0) OR (kind<>'stock_receive' AND bill_id IS NULL AND amount=0))
);

CREATE TABLE marks (
 school_id TEXT NOT NULL, subject_id TEXT NOT NULL, student_id TEXT NOT NULL, obtained INTEGER NOT NULL CHECK(obtained>=0),
 PRIMARY KEY(school_id,subject_id,student_id),
 FOREIGN KEY(school_id,subject_id) REFERENCES exam_subjects(school_id,id),
 FOREIGN KEY(school_id,student_id) REFERENCES students(school_id,id)
);

CREATE TABLE operations_monitor_runs (
 school_id TEXT NOT NULL REFERENCES schools(id),
 kind TEXT NOT NULL CHECK(kind IN('service','finance')),
 source TEXT NOT NULL CHECK(source IN('scheduled','manual')),
 slot_at INTEGER NOT NULL CHECK(typeof(slot_at)='integer' AND slot_at>=0),
 checked_at INTEGER NOT NULL CHECK(typeof(checked_at)='integer' AND checked_at>=0),
 status TEXT NOT NULL CHECK(status IN('pass','attention','failed')),
 issue_codes TEXT NOT NULL CHECK(json_valid(issue_codes) AND json_type(issue_codes)='array' AND json_array_length(issue_codes)<=12),
 duration_ms INTEGER NOT NULL CHECK(typeof(duration_ms)='integer' AND duration_ms BETWEEN 0 AND 600000),
 release TEXT NOT NULL CHECK(length(release) BETWEEN 1 AND 30),
 PRIMARY KEY(school_id,kind,source,slot_at)
);

CREATE TABLE payments (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL, challan_id TEXT NOT NULL, receipt_no TEXT NOT NULL,
 amount INTEGER NOT NULL CHECK(amount>0), paid_on TEXT NOT NULL, method TEXT NOT NULL CHECK(method IN('Cash','Bank transfer','Cheque','Other')),
 reference TEXT NOT NULL, collected_by TEXT NOT NULL, created_at TEXT NOT NULL,
 UNIQUE(school_id,receipt_no), FOREIGN KEY(school_id,challan_id) REFERENCES challans(school_id,id),
 FOREIGN KEY(school_id,collected_by) REFERENCES users(school_id,id)
);

CREATE TABLE school_homework (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL REFERENCES schools(id),
 class_id TEXT NOT NULL, author_id TEXT NOT NULL, subject TEXT NOT NULL,
 title TEXT NOT NULL, instructions TEXT NOT NULL, due_on TEXT NOT NULL,
 archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 UNIQUE(school_id,id),
 FOREIGN KEY(school_id,class_id) REFERENCES classes(school_id,id),
 FOREIGN KEY(school_id,author_id) REFERENCES users(school_id,id)
);

CREATE TABLE school_timetable (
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

CREATE TABLE schools (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, campus TEXT NOT NULL, session TEXT NOT NULL, demo INTEGER NOT NULL DEFAULT 1 CHECK(demo IN(0,1))
);

CREATE TABLE session_activity (
 token_hash TEXT PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE,
 last_seen_at INTEGER NOT NULL CHECK(last_seen_at>=0)
);

CREATE TABLE session_idle_checks(token_hash TEXT NOT NULL CHECK(length(token_hash)=64));

CREATE TABLE sessions (
 token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL
);

CREATE TABLE staff_profiles (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL REFERENCES schools(id), staff_no TEXT NOT NULL, name TEXT NOT NULL,
 designation TEXT NOT NULL, department TEXT NOT NULL, joined_on TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN('active','inactive')),
 user_id TEXT, updated_at TEXT NOT NULL,
 UNIQUE(school_id,staff_no), UNIQUE(school_id,user_id),
 FOREIGN KEY(school_id,user_id) REFERENCES users(school_id,id)
);

CREATE TABLE student_lifecycle_events (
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

CREATE TABLE students (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL REFERENCES schools(id), class_id TEXT NOT NULL, admission_no TEXT NOT NULL,
 name TEXT NOT NULL, guardian TEXT NOT NULL, roll TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN('active','inactive')),
 concession INTEGER NOT NULL DEFAULT 0 CHECK(concession>=0), admitted TEXT NOT NULL,
 UNIQUE(school_id,id), UNIQUE(school_id,admission_no), UNIQUE(school_id,class_id,roll),
 FOREIGN KEY(school_id,class_id) REFERENCES classes(school_id,id)
);

CREATE TABLE teacher_classes (
 school_id TEXT NOT NULL, user_id TEXT NOT NULL, class_id TEXT NOT NULL,
 PRIMARY KEY(school_id,user_id,class_id),
 FOREIGN KEY(school_id,user_id) REFERENCES users(school_id,id),
 FOREIGN KEY(school_id,class_id) REFERENCES classes(school_id,id)
);

CREATE TABLE users (
 id TEXT PRIMARY KEY, school_id TEXT NOT NULL REFERENCES schools(id), email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN('admin','accountant','teacher','student','parent')), password_hash TEXT NOT NULL,
 student_id TEXT, active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)),
 UNIQUE(school_id,id), FOREIGN KEY(school_id,student_id) REFERENCES students(school_id,id),
 CHECK((role IN('student','parent') AND student_id IS NOT NULL) OR (role NOT IN('student','parent') AND student_id IS NULL))
);

CREATE UNIQUE INDEX admin_one_rollover ON admin_batch_runs(school_id,from_session) WHERE kind='rollover';

CREATE UNIQUE INDEX admin_one_rollover_day ON admin_batch_runs(school_id,effective_on) WHERE kind='rollover';

CREATE INDEX attendance_revision_scope ON attendance_revisions(school_id,student_id,day,recorded_at);

CREATE INDEX attendance_school_day ON attendance(school_id,day,student_id);

CREATE INDEX audit_school_date ON audit(school_id,created_at DESC);

CREATE INDEX auth_rate_limits_expiry ON auth_rate_limits(window_start);

CREATE INDEX challan_month ON challans(school_id,month);

CREATE UNIQUE INDEX classes_section_casefold ON classes(school_id,lower(grade),lower(section));

CREATE INDEX comm_case_school ON comm_cases(school_id,student_id,topic,created_at);

CREATE INDEX comm_message_author ON comm_messages(school_id,created_by,created_at,id);

CREATE INDEX comm_message_source ON comm_messages(school_id,kind,source_id,source_period);

CREATE INDEX comm_recipient_inbox ON comm_recipients(school_id,user_id,delivered_at,message_id);

CREATE INDEX exam_school_class_date ON exams(school_id,class_id,date);

CREATE UNIQUE INDEX exam_subject_casefold ON exam_subjects(school_id,exam_id,lower(name));

CREATE INDEX finance_adjustments_posting_date ON finance_fee_adjustments(school_id,posted_on);

CREATE INDEX finance_fee_adjustments_invoice ON finance_fee_adjustments(school_id,challan_id,posted_on);

CREATE INDEX finance_operation_scope ON finance_operations(school_id,target_id,kind,posted_on);

CREATE INDEX finance_operations_posting_date ON finance_operations(school_id,posted_on,kind,target_id);

CREATE UNIQUE INDEX finance_payment_scope ON payments(school_id,id);

CREATE UNIQUE INDEX finance_salary_period ON finance_operations(school_id,target_id,period) WHERE kind='salary_accrue';

CREATE UNIQUE INDEX finance_supplier_invoice ON finance_operations(school_id,target_id,reference COLLATE NOCASE) WHERE kind='supplier_bill';

CREATE INDEX finance_voucher_date ON finance_vouchers(school_id,posted_on);

CREATE INDEX finance_voucher_reversals_date ON finance_voucher_reversals(school_id,reversed_on,voucher_id);

CREATE INDEX homework_scope ON school_homework(school_id,class_id,due_on);

CREATE UNIQUE INDEX hr_attendance_initial ON hr_attendance_events(school_id,staff_id,day) WHERE prior_id IS NULL;

CREATE UNIQUE INDEX hr_attendance_next ON hr_attendance_events(school_id,prior_id) WHERE prior_id IS NOT NULL;

CREATE INDEX hr_attendance_scope ON hr_attendance_events(school_id,staff_id,day);

CREATE INDEX hr_employment_scope ON hr_employment_history(school_id,staff_id,effective_on,seq);

CREATE INDEX hr_leave_staff_dates ON hr_leave_requests(school_id,staff_id,start_on,end_on);

CREATE UNIQUE INDEX hr_staff_school_identity ON staff_profiles(school_id,id);

CREATE INDEX inv_requests_bill ON inv_requests(school_id,bill_id);

CREATE INDEX inv_requests_code ON inv_requests(school_id,code COLLATE NOCASE);

CREATE INDEX inv_requests_created ON inv_requests(school_id,created_at);

CREATE INDEX inv_requests_target ON inv_requests(school_id,target_id,kind);

CREATE INDEX lifecycle_student_date ON student_lifecycle_events(school_id,student_id,effective_on);

CREATE INDEX marks_school_student ON marks(school_id,student_id,subject_id);

CREATE INDEX operations_monitor_retention ON operations_monitor_runs(slot_at);

CREATE INDEX payment_challan ON payments(school_id,challan_id);

CREATE INDEX payment_school_date ON payments(school_id,paid_on,challan_id);

CREATE INDEX reversal_school_date ON finance_payment_reversals(school_id,reversed_on,payment_id);

CREATE INDEX session_activity_last_seen ON session_activity(last_seen_at);

CREATE INDEX sessions_expiry ON sessions(expires_at);

CREATE INDEX sessions_user_expiry ON sessions(user_id,expires_at);

CREATE UNIQUE INDEX staff_number_casefold ON staff_profiles(school_id,lower(staff_no));

CREATE INDEX staff_school_status ON staff_profiles(school_id,status);

CREATE INDEX student_class ON students(school_id,class_id);

CREATE UNIQUE INDEX students_admission_casefold ON students(school_id,lower(admission_no));

CREATE UNIQUE INDEX students_roll_casefold ON students(school_id,class_id,lower(roll));

CREATE INDEX teacher_classes_class_user ON teacher_classes(school_id,class_id,user_id);

CREATE INDEX timetable_scope ON school_timetable(school_id,weekday,class_id,teacher_id);

CREATE VIEW comm_case_access AS SELECT c.school_id,c.id AS case_id,u.id AS user_id,u.role
 FROM comm_cases c JOIN users u ON u.school_id=c.school_id AND u.active=1 JOIN students s ON s.school_id=c.school_id AND s.id=c.student_id
 WHERE u.role='admin' OR (u.role='parent' AND u.id=c.parent_id AND u.student_id=c.student_id) OR
 (u.role='accountant' AND c.topic='Fees') OR (u.role='teacher' AND s.status='active' AND c.topic IN('Academic','Attendance') AND EXISTS(SELECT 1 FROM teacher_classes t WHERE t.school_id=c.school_id AND t.class_id=s.class_id AND t.user_id=u.id));

CREATE VIEW comm_case_status AS SELECT c.*,CASE WHEN x.case_id IS NULL THEN 'open' ELSE 'closed' END AS status,x.actor_id AS closed_by,x.created_at AS closed_at,x.reason AS closure_reason,
 COALESCE((SELECT MAX(p.created_at) FROM comm_case_posts p WHERE p.school_id=c.school_id AND p.case_id=c.id),c.created_at) AS last_activity
 FROM comm_cases c LEFT JOIN comm_case_closures x ON x.school_id=c.school_id AND x.case_id=c.id;

CREATE VIEW comm_eligible_recipients AS
 SELECT m.school_id,m.id AS message_id,u.id AS user_id,u.role,u.student_id,s.class_id
 FROM comm_messages m JOIN users u ON u.school_id=m.school_id AND u.active=1 LEFT JOIN students s ON s.school_id=u.school_id AND s.id=u.student_id
 WHERE (m.audience='staff' AND u.role IN('admin','teacher','accountant')) OR
 (u.role IN('parent','student') AND s.status='active' AND (
 m.audience='families' OR (m.audience='guardian' AND u.role='parent' AND s.id=m.student_id) OR
 (m.audience='class' AND ((m.kind='result' AND EXISTS(SELECT 1 FROM exam_subjects es JOIN marks x ON x.school_id=es.school_id AND x.subject_id=es.id WHERE es.school_id=m.school_id AND es.exam_id=m.source_id AND x.student_id=s.id)) OR (m.kind<>'result' AND s.class_id=m.class_id)))
 ));

CREATE VIEW comm_inbox_scope AS SELECT r.*,m.status,m.ack_required FROM comm_recipients r JOIN users u ON u.school_id=r.school_id AND u.id=r.user_id
 JOIN comm_message_status m ON m.school_id=r.school_id AND m.id=r.message_id WHERE u.active=1 AND u.role=r.role AND u.student_id IS r.student_id AND m.status='published';

CREATE VIEW comm_message_status AS SELECT m.*,CASE WHEN x.message_id IS NOT NULL THEN 'retracted' ELSE COALESCE(d.decision,'pending') END AS status,
 d.actor_id AS reviewed_by,d.created_at AS reviewed_at,d.reason AS decision_reason,x.created_at AS retracted_at,x.reason AS retraction_reason
 FROM comm_messages m LEFT JOIN comm_decisions d ON d.school_id=m.school_id AND d.message_id=m.id LEFT JOIN comm_retractions x ON x.school_id=m.school_id AND x.message_id=m.id;

CREATE VIEW comm_message_valid AS
 SELECT m.school_id,m.id FROM comm_messages m JOIN users u ON u.school_id=m.school_id AND u.id=m.created_by
 LEFT JOIN students s ON s.school_id=m.school_id AND s.id=m.student_id
 WHERE u.active=1 AND
 (m.audience<>'guardian' OR (s.status='active' AND s.class_id=m.class_id)) AND
 ((u.role='admin') OR (u.role='teacher' AND m.kind IN('notice','attendance','result') AND m.audience IN('class','guardian') AND EXISTS(SELECT 1 FROM teacher_classes t WHERE t.school_id=m.school_id AND t.user_id=u.id AND t.class_id=m.class_id)) OR (u.role='accountant' AND m.kind='fee' AND m.audience='guardian')) AND
 (
  m.kind='notice' OR
  (m.kind='attendance' AND m.audience='guardian' AND EXISTS(
   SELECT 1 FROM attendance_revisions r JOIN attendance a ON a.school_id=r.school_id AND a.student_id=r.student_id AND a.day=r.day
   WHERE r.school_id=m.school_id AND r.id=m.source_id AND r.student_id=m.student_id AND r.day=m.source_period AND r.new_status IN('Absent','Late') AND a.status=r.new_status AND m.source_state=r.new_status
   AND r.rowid=(SELECT z.rowid FROM attendance_revisions z WHERE z.school_id=r.school_id AND z.student_id=r.student_id AND z.day=r.day ORDER BY z.rowid DESC LIMIT 1)
   AND m.title='Attendance update' AND m.body='Attendance on '||r.day||' was recorded as '||r.new_status||'. Open Attendance to review the current record.'
  )) OR
  (m.kind='fee' AND m.audience='guardian' AND EXISTS(
   SELECT 1 FROM finance_invoice_totals c WHERE c.school_id=m.school_id AND c.id=m.source_id AND c.student_id=m.student_id AND c.month=m.source_period AND m.source_state IS NULL AND c.due_date<=date('now','+5 hours')
   AND c.net_total>COALESCE((SELECT SUM(p.amount) FROM finance_invoice_payment_events p WHERE p.school_id=c.school_id AND p.challan_id=c.id),0)
   AND m.title='Fee reminder' AND m.body='A fee balance remains outstanding for '||c.month||'. Open Fees to check the current balance and payment history.'
  )) OR
  (m.kind='result' AND m.audience='class' AND EXISTS(
   SELECT 1 FROM exams e WHERE e.school_id=m.school_id AND e.id=m.source_id AND e.class_id=m.class_id AND e.date=m.source_period AND e.published=1 AND m.source_state IS NULL
   AND EXISTS(SELECT 1 FROM exam_subjects es JOIN marks x ON x.school_id=es.school_id AND x.subject_id=es.id WHERE es.school_id=e.school_id AND es.exam_id=e.id)
   AND m.title='Academic result published' AND m.body='An assessment result is available. Open Exams & results to view the authorized published record.'
  ))
 );

CREATE VIEW finance_active_payments AS
 SELECT p.* FROM payments p WHERE NOT EXISTS(SELECT 1 FROM finance_payment_reversals r WHERE r.school_id=p.school_id AND r.payment_id=p.id);

CREATE VIEW finance_advance_balances AS SELECT a.*,a.amount-COALESCE((SELECT SUM(x.amount) FROM finance_operations x WHERE x.school_id=a.school_id AND x.target_id=a.id AND x.kind IN('advance_apply','advance_refund')),0) AS balance,
 (SELECT name FROM students s WHERE s.school_id=a.school_id AND s.id=a.target_id) AS student_name
 FROM finance_operations a WHERE a.kind='advance_receive';

CREATE VIEW finance_bank_book AS SELECT event_id,school_id,posted_on,document_no,description,CASE WHEN debit_account='bank' THEN amount ELSE -amount END AS amount FROM finance_journal WHERE debit_account='bank' OR credit_account='bank';

CREATE VIEW finance_bank_eligible AS SELECT s.id AS statement_id,b.* FROM finance_bank_statements s JOIN finance_bank_book b ON b.school_id=s.school_id AND substr(b.posted_on,1,7)=s.month
 UNION ALL SELECT s.statement_id,b.* FROM finance_bank_previous s JOIN finance_bank_deferred d ON d.school_id=s.school_id AND d.statement_id=s.previous_id JOIN finance_bank_book b ON b.school_id=d.school_id AND b.event_id=d.event_id;

CREATE VIEW finance_bank_previous AS SELECT s.id AS statement_id,s.school_id,p.id AS previous_id,p.month AS previous_month,p.closing AS previous_closing FROM finance_bank_statements s LEFT JOIN finance_bank_statements p ON p.school_id=s.school_id AND p.id=(SELECT x.id FROM finance_bank_statements x JOIN finance_bank_resolutions r ON r.school_id=x.school_id AND r.statement_id=x.id AND r.status='finalized' WHERE x.school_id=s.school_id AND x.month<s.month ORDER BY x.month DESC LIMIT 1);

CREATE VIEW finance_bank_status AS SELECT s.*,COALESCE(r.status,'draft') AS status,p.previous_month,p.previous_closing,
 (SELECT COUNT(*) FROM finance_bank_lines l WHERE l.school_id=s.school_id AND l.statement_id=s.id) AS line_count,
 (SELECT COUNT(*) FROM finance_bank_lines l JOIN finance_bank_matches m ON m.school_id=l.school_id AND m.line_id=l.id WHERE l.school_id=s.school_id AND l.statement_id=s.id) AS matched_count,
 (SELECT COALESCE(SUM(l.amount),0) FROM finance_bank_lines l WHERE l.school_id=s.school_id AND l.statement_id=s.id) AS line_total,
 (SELECT COALESCE(SUM(b.amount),0) FROM finance_bank_book b WHERE b.school_id=s.school_id AND b.posted_on<s.month||'-01') AS book_opening,
 (SELECT COALESCE(SUM(b.amount),0) FROM finance_bank_book b WHERE b.school_id=s.school_id AND substr(b.posted_on,1,7)<=s.month) AS book_closing,
 (SELECT COUNT(*) FROM finance_bank_eligible b WHERE b.school_id=s.school_id AND b.statement_id=s.id AND NOT EXISTS(SELECT 1 FROM finance_bank_matches m JOIN finance_bank_lines l ON l.school_id=m.school_id AND l.id=m.line_id WHERE m.school_id=b.school_id AND m.event_id=b.event_id AND l.statement_id=s.id)) AS unmatched_book,
 (SELECT COALESCE(SUM(d.amount),0) FROM finance_bank_deferred d WHERE d.school_id=s.school_id AND d.statement_id=s.id) AS deferred_total,
 (SELECT COUNT(*) FROM finance_bank_deferred d WHERE d.school_id=s.school_id AND d.statement_id=s.id) AS deferred_count
 FROM finance_bank_statements s LEFT JOIN finance_bank_resolutions r ON r.school_id=s.school_id AND r.statement_id=s.id LEFT JOIN finance_bank_previous p ON p.school_id=s.school_id AND p.statement_id=s.id;

CREATE VIEW finance_bill_events AS SELECT school_id,challan_id,paid_on AS event_on,amount FROM finance_invoice_payment_events UNION ALL SELECT school_id,challan_id,posted_on,amount FROM finance_fee_adjustments;

CREATE VIEW finance_core_journal AS SELECT * FROM finance_legacy_journal UNION ALL
 SELECT 'adjustment:'||id,school_id,posted_on,CASE WHEN amount>0 THEN 'Fee credit note' ELSE 'Fee debit note' END,document_no,reason,CASE WHEN amount>0 THEN 'concessions' ELSE 'receivable' END,CASE WHEN amount>0 THEN 'receivable' ELSE 'fee-income' END,abs(amount),id,NULL,'',actor_id,created_at,(SELECT number FROM challans c WHERE c.school_id=a.school_id AND c.id=a.challan_id) FROM finance_fee_adjustments a;

CREATE VIEW finance_invoice_payment_events AS
 SELECT * FROM finance_receipt_events
 UNION ALL
 SELECT o.id,o.school_id,p.challan_id,'OP-'||upper(replace(o.id,'-','')),-o.amount,o.posted_on,CASE o.account WHEN 'bank' THEN 'Bank transfer' ELSE 'Cash' END,o.reason,o.actor_id,o.created_at,'Partial refund',p.id,NULL,NULL
 FROM finance_operations o JOIN payments p ON p.school_id=o.school_id AND p.id=o.target_id WHERE o.kind='fee_refund'
 UNION ALL
 SELECT o.id,o.school_id,o.related_id,'OP-'||upper(replace(o.id,'-','')),o.amount,o.posted_on,'Advance credit',o.reason,o.actor_id,o.created_at,'Advance application',o.id,NULL,NULL
 FROM finance_operations o WHERE o.kind='advance_apply';

CREATE VIEW finance_invoice_totals AS SELECT c.*,c.gross-c.concession-COALESCE((SELECT SUM(a.amount) FROM finance_fee_adjustments a WHERE a.school_id=c.school_id AND a.challan_id=c.id),0) AS net_total,COALESCE((SELECT SUM(a.amount) FROM finance_fee_adjustments a WHERE a.school_id=c.school_id AND a.challan_id=c.id),0) AS net_credit FROM challans c;

CREATE VIEW finance_journal AS SELECT * FROM finance_core_journal UNION ALL SELECT * FROM finance_operational_journal;

CREATE VIEW finance_legacy_journal AS SELECT 'bill:'||id AS event_id,school_id,month||'-01' AS posted_on,'Fee bill' AS kind,number AS document_no,'Monthly tuition billed' AS description,'receivable' AS debit_account,'fee-income' AS credit_account,gross AS amount,id AS source_id,NULL AS reversal_no,'' AS external_reference,NULL AS actor_id,created_at,NULL AS original_document FROM challans WHERE gross>0
 UNION ALL
 SELECT 'discount:'||id,school_id,month||'-01','Concession',number,'Tuition concession','concessions','receivable',concession,id,NULL,'',NULL,created_at,NULL FROM challans WHERE concession>0
 UNION ALL
 SELECT 'receipt:'||id,school_id,paid_on,event_kind,receipt_no,CASE WHEN event_kind='Receipt' THEN 'Fee receipt' ELSE 'Receipt reversal' END,CASE WHEN amount>0 THEN CASE method WHEN 'Cash' THEN 'cash' WHEN 'Bank transfer' THEN 'bank' ELSE 'clearing' END ELSE 'receivable' END,CASE WHEN amount>0 THEN 'receivable' ELSE CASE method WHEN 'Cash' THEN 'cash' WHEN 'Bank transfer' THEN 'bank' ELSE 'clearing' END END,ABS(e.amount),e.payment_id,e.reversal_no,e.reference,e.collected_by,e.created_at,CASE WHEN e.event_kind='Reversal' THEN (SELECT p.receipt_no FROM payments p WHERE p.school_id=e.school_id AND p.id=e.payment_id) ELSE NULL END FROM finance_receipt_events e
 UNION ALL
 SELECT 'voucher:'||v.id,v.school_id,v.posted_on,'Voucher',v.voucher_no,v.description,v.debit_account,v.credit_account,v.amount,v.id,r.reversal_no,v.reference,v.created_by,v.created_at,NULL FROM finance_vouchers v LEFT JOIN finance_voucher_reversals r ON r.school_id=v.school_id AND r.voucher_id=v.id
 UNION ALL
 SELECT 'voucher-reversal:'||r.id,r.school_id,r.reversed_on,'Voucher reversal',r.reversal_no,r.reason,v.credit_account,v.debit_account,v.amount,v.id,NULL,v.reference,r.reversed_by,r.created_at,v.voucher_no FROM finance_voucher_reversals r JOIN finance_vouchers v ON v.school_id=r.school_id AND v.id=r.voucher_id;

CREATE VIEW finance_obligation_balances AS SELECT o.*,
 o.amount+COALESCE((SELECT SUM(CASE WHEN x.kind='obligation_debit' THEN x.amount ELSE -x.amount END) FROM finance_operations x WHERE x.school_id=o.school_id AND x.target_id=o.id AND x.kind IN('obligation_pay','obligation_debit','obligation_credit')),0) AS balance,
 COALESCE((SELECT SUM(x.amount) FROM finance_operations x WHERE x.school_id=o.school_id AND x.target_id=o.id AND x.kind='obligation_pay'),0) AS paid,
 CASE WHEN o.kind='salary_accrue' THEN (SELECT name FROM staff_profiles s WHERE s.school_id=o.school_id AND s.id=o.target_id) ELSE (SELECT name FROM finance_suppliers s WHERE s.school_id=o.school_id AND s.id=o.target_id) END AS party_name
 FROM finance_operations o WHERE o.kind IN('salary_accrue','supplier_bill');

CREATE VIEW finance_operational_journal AS
 SELECT 'operation:'||o.id AS event_id,o.school_id,o.posted_on,
 CASE o.kind WHEN 'salary_accrue' THEN 'Salary accrual' WHEN 'supplier_bill' THEN 'Supplier bill' WHEN 'obligation_pay' THEN 'Payable settlement' WHEN 'obligation_credit' THEN 'Payable credit note' WHEN 'obligation_debit' THEN 'Payable debit note' WHEN 'advance_receive' THEN 'Advance deposit' WHEN 'advance_apply' THEN 'Advance application' WHEN 'advance_refund' THEN 'Unused advance refund' ELSE 'Partial fee refund' END AS kind,
 'OP-'||upper(replace(o.id,'-','')) AS document_no,o.reason AS description,
 CASE o.kind WHEN 'salary_accrue' THEN 'salary' WHEN 'supplier_bill' THEN o.account WHEN 'obligation_pay' THEN CASE root.kind WHEN 'salary_accrue' THEN 'salary-payable' ELSE 'trade-payable' END WHEN 'obligation_credit' THEN CASE root.kind WHEN 'salary_accrue' THEN 'salary-payable' ELSE 'trade-payable' END WHEN 'obligation_debit' THEN root.account WHEN 'advance_receive' THEN o.account WHEN 'advance_apply' THEN 'advances' WHEN 'advance_refund' THEN 'advances' ELSE 'receivable' END AS debit_account,
 CASE o.kind WHEN 'salary_accrue' THEN 'salary-payable' WHEN 'supplier_bill' THEN 'trade-payable' WHEN 'obligation_pay' THEN o.account WHEN 'obligation_credit' THEN root.account WHEN 'obligation_debit' THEN CASE root.kind WHEN 'salary_accrue' THEN 'salary-payable' ELSE 'trade-payable' END WHEN 'advance_receive' THEN 'advances' WHEN 'advance_apply' THEN 'receivable' WHEN 'advance_refund' THEN o.account ELSE o.account END AS credit_account,
 o.amount,o.id AS source_id,NULL AS reversal_no,o.reference AS external_reference,o.actor_id,o.created_at,
 CASE WHEN root.id IS NOT NULL THEN 'OP-'||upper(replace(root.id,'-','')) WHEN p.id IS NOT NULL THEN p.receipt_no ELSE NULL END AS original_document
 FROM finance_operations o LEFT JOIN finance_operations root ON root.school_id=o.school_id AND root.id=o.target_id AND o.kind IN('obligation_pay','obligation_credit','obligation_debit','advance_refund','advance_apply') LEFT JOIN payments p ON p.school_id=o.school_id AND p.id=o.target_id AND o.kind='fee_refund';

CREATE VIEW finance_receipt_balance_violations AS SELECT r.school_id,r.challan_id,r.paid_on,r.net,c.gross-c.concession AS billed FROM finance_receipt_daily_running r JOIN challans c ON c.school_id=r.school_id AND c.id=r.challan_id WHERE r.net>c.gross-c.concession;

CREATE VIEW finance_receipt_daily_running AS SELECT school_id,challan_id,event_on AS paid_on,SUM(SUM(amount)) OVER(PARTITION BY school_id,challan_id ORDER BY event_on ROWS UNBOUNDED PRECEDING) AS net FROM finance_bill_events GROUP BY school_id,challan_id,event_on;

CREATE VIEW finance_receipt_events AS
 SELECT p.id,p.school_id,p.challan_id,p.receipt_no,p.amount,p.paid_on,p.method,p.reference,p.collected_by,p.created_at,'Receipt' AS event_kind,p.id AS payment_id,r.reversal_no,r.reversed_on FROM payments p LEFT JOIN finance_payment_reversals r ON r.school_id=p.school_id AND r.payment_id=p.id
 UNION ALL
 SELECT r.id,r.school_id,p.challan_id,r.reversal_no,-p.amount,r.reversed_on,p.method,r.reason,r.reversed_by,r.created_at,'Reversal',p.id,NULL,NULL FROM finance_payment_reversals r JOIN payments p ON p.school_id=r.school_id AND p.id=r.payment_id;

CREATE VIEW finance_source_manifest AS SELECT * FROM finance_source_receivable_manifest UNION ALL SELECT * FROM finance_source_other_manifest;

CREATE VIEW finance_source_other_manifest AS
 SELECT school_id,posted_on,'voucher:'||id AS event_id,amount,0 AS fee_billed,0 AS fee_settled FROM finance_vouchers
 UNION ALL SELECT r.school_id,r.reversed_on,'voucher-reversal:'||r.id,v.amount,0,0 FROM finance_voucher_reversals r JOIN finance_vouchers v ON v.school_id=r.school_id AND v.id=r.voucher_id
 UNION ALL SELECT school_id,posted_on,'adjustment:'||id,abs(amount),-amount,0 FROM finance_fee_adjustments
 UNION ALL SELECT school_id,posted_on,'operation:'||id,amount,0,CASE kind WHEN 'advance_apply' THEN amount WHEN 'fee_refund' THEN -amount ELSE 0 END FROM finance_operations;

CREATE VIEW finance_source_receivable_manifest AS
 SELECT school_id,month||'-01' AS posted_on,'bill:'||id AS event_id,gross AS amount,gross AS fee_billed,0 AS fee_settled FROM challans WHERE gross>0
 UNION ALL SELECT school_id,month||'-01','discount:'||id,concession,-concession,0 FROM challans WHERE concession>0
 UNION ALL SELECT school_id,paid_on,'receipt:'||id,amount,0,amount FROM payments
 UNION ALL SELECT r.school_id,r.reversed_on,'receipt:'||r.id,p.amount,0,-p.amount FROM finance_payment_reversals r JOIN payments p ON p.school_id=r.school_id AND p.id=r.payment_id;

CREATE VIEW hr_attendance_current AS SELECT e.* FROM hr_attendance_events e
 WHERE NOT EXISTS(SELECT 1 FROM hr_attendance_events n WHERE n.school_id=e.school_id AND n.prior_id=e.id);

CREATE VIEW hr_leave_status AS
 SELECT r.*,CASE WHEN c.request_id IS NOT NULL THEN 'cancelled' ELSE COALESCE(d.decision,'pending') END AS status,
  d.actor_id AS reviewed_by,d.created_at AS reviewed_at,d.reason AS decision_reason,c.actor_id AS cancelled_by,c.created_at AS cancelled_at,c.reason AS cancellation_reason
 FROM hr_leave_requests r LEFT JOIN hr_leave_decisions d ON d.school_id=r.school_id AND d.request_id=r.id LEFT JOIN hr_leave_cancellations c ON c.school_id=r.school_id AND c.request_id=r.id;

CREATE VIEW institution_config_status AS
 SELECT v.*,CASE WHEN v.intent='draft' THEN 'draft' ELSE COALESCE(d.decision,'pending') END AS status,d.actor_id AS reviewed_by,d.reason AS decision_reason,d.created_at AS reviewed_at
 FROM institution_config_versions v LEFT JOIN institution_config_decisions d ON d.school_id=v.school_id AND d.version_id=v.id;

CREATE VIEW inv_approved AS SELECT r.*,d.rowid AS approval_order,d.created_at AS approved_at,d.actor_id AS approved_by FROM inv_requests r JOIN inv_decisions d ON d.school_id=r.school_id AND d.request_id=r.id AND d.decision='approved';

CREATE VIEW inv_asset_state AS
 SELECT root.id,root.school_id,root.code,root.name,root.category,root.event_on AS acquisition_date,root.amount AS linked_acquisition_cost,root.bill_id AS acquisition_bill_id,
 last.id AS revision,last.event_on AS last_event_on,loc.location,loc.class_id,
 CASE (SELECT st.kind FROM inv_approved st WHERE st.school_id=root.school_id AND (st.target_id=root.id OR st.id=root.id) AND st.kind<>'asset_move' ORDER BY st.approval_order DESC LIMIT 1)
 WHEN 'asset_damage' THEN 'damaged' WHEN 'asset_repair_start' THEN 'maintenance' WHEN 'asset_lost' THEN 'lost' WHEN 'asset_recover' THEN 'damaged' WHEN 'asset_retire' THEN 'retired' ELSE 'active' END AS state,
 COALESCE((SELECT SUM(r.amount) FROM inv_approved r WHERE r.school_id=root.school_id AND r.target_id=root.id AND r.kind='asset_repair_done'),0) AS linked_repair_cost
 FROM inv_approved root
 JOIN inv_approved last ON last.school_id=root.school_id AND last.id=(SELECT x.id FROM inv_approved x WHERE x.school_id=root.school_id AND (x.target_id=root.id OR x.id=root.id) ORDER BY x.approval_order DESC LIMIT 1)
 JOIN inv_approved loc ON loc.school_id=root.school_id AND loc.id=(SELECT x.id FROM inv_approved x WHERE x.school_id=root.school_id AND (x.target_id=root.id OR x.id=root.id) AND x.kind IN('asset_register','asset_move') ORDER BY x.approval_order DESC LIMIT 1)
 WHERE root.kind='asset_register';

CREATE VIEW inv_bill_capacity AS
 SELECT b.id,b.school_id,b.account,b.reference,b.posted_on,s.name AS supplier,b.amount
 + COALESCE((SELECT SUM(CASE WHEN n.kind='obligation_debit' THEN n.amount ELSE -n.amount END) FROM finance_operations n WHERE n.school_id=b.school_id AND n.target_id=b.id AND n.kind IN('obligation_credit','obligation_debit')),0) AS net_amount,
 COALESCE((SELECT SUM(r.amount) FROM inv_approved r WHERE r.school_id=b.school_id AND r.bill_id=b.id),0) AS allocated
 FROM finance_operations b JOIN finance_suppliers s ON s.school_id=b.school_id AND s.id=b.target_id WHERE b.kind='supplier_bill' AND b.account IN('equipment','other-assets','supplies','maintenance');

CREATE VIEW inv_request_status AS SELECT r.*,COALESCE(d.decision,'pending') AS status,d.actor_id AS reviewed_by,d.reason AS decision_reason,d.created_at AS reviewed_at
 FROM inv_requests r LEFT JOIN inv_decisions d ON d.school_id=r.school_id AND d.request_id=r.id;

CREATE VIEW inv_stock_state AS
 SELECT root.id,root.school_id,root.code,root.name,root.category,root.unit,root.reorder_level,last.id AS revision,last.event_on AS last_event_on,
 COALESCE((SELECT SUM(CASE WHEN x.kind IN('stock_receive','stock_adjust_up') THEN x.quantity ELSE -x.quantity END) FROM inv_approved x WHERE x.school_id=root.school_id AND x.target_id=root.id),0) AS on_hand
 FROM inv_approved root JOIN inv_approved last ON last.school_id=root.school_id AND last.id=(SELECT x.id FROM inv_approved x WHERE x.school_id=root.school_id AND (x.target_id=root.id OR x.id=root.id) ORDER BY x.approval_order DESC LIMIT 1)
 WHERE root.kind='stock_register';

CREATE VIEW inv_valid_requests AS
 SELECT r.school_id,r.id FROM inv_requests r JOIN users u ON u.school_id=r.school_id AND u.id=r.created_by
 WHERE u.active=1 AND u.role IN('admin','accountant') AND r.event_on<=date('now','+5 hours')
 AND (r.bill_id IS NULL OR EXISTS(SELECT 1 FROM inv_bill_capacity b WHERE b.school_id=r.school_id AND b.id=r.bill_id AND b.posted_on<=r.event_on AND b.net_amount-b.allocated>=r.amount AND
 ((r.kind='asset_register' AND b.account IN('equipment','other-assets')) OR (r.kind='stock_receive' AND b.account='supplies') OR (r.kind='asset_repair_done' AND b.account='maintenance'))))
 AND (
 (r.kind IN('asset_register','stock_register') AND NOT EXISTS(SELECT 1 FROM inv_approved a WHERE a.school_id=r.school_id AND a.id<>r.id AND a.kind=r.kind AND a.code=r.code COLLATE NOCASE))
 OR (r.kind LIKE 'asset_%' AND r.kind<>'asset_register' AND EXISTS(
 SELECT 1 FROM inv_asset_state a WHERE a.school_id=r.school_id AND a.id=r.target_id AND a.revision=r.expected_revision AND a.last_event_on<=r.event_on AND
 ((r.kind='asset_move' AND a.state='active' AND (a.location<>r.location OR a.class_id IS NOT r.class_id)) OR
 (r.kind='asset_damage' AND a.state='active') OR (r.kind='asset_repair_start' AND a.state IN('active','damaged')) OR (r.kind='asset_repair_done' AND a.state='maintenance') OR
 (r.kind='asset_lost' AND a.state IN('active','damaged')) OR (r.kind='asset_recover' AND a.state='lost') OR (r.kind='asset_retire' AND a.state IN('active','damaged','lost')))))
 OR (r.kind IN('stock_receive','stock_issue','stock_adjust_up','stock_adjust_down') AND EXISTS(
 SELECT 1 FROM inv_stock_state s WHERE s.school_id=r.school_id AND s.id=r.target_id AND s.revision=r.expected_revision AND s.last_event_on<=r.event_on AND
 ((r.kind IN('stock_receive','stock_adjust_up') AND s.on_hand+r.quantity<=1000000) OR (r.kind IN('stock_issue','stock_adjust_down') AND s.on_hand>=r.quantity))))
 );

CREATE TRIGGER attendance_authorize_insert BEFORE INSERT ON attendance
 WHEN NOT EXISTS(
 SELECT 1 FROM students st JOIN users u ON u.school_id=st.school_id AND u.id=NEW.marked_by
 LEFT JOIN student_lifecycle_events ev ON ev.id=(SELECT e.id FROM student_lifecycle_events e WHERE e.school_id=st.school_id AND e.student_id=st.id AND e.effective_on>NEW.day ORDER BY e.effective_on LIMIT 1)
 WHERE st.school_id=NEW.school_id AND st.id=NEW.student_id AND st.admitted<=NEW.day
 AND COALESCE(ev.from_status,st.status)='active' AND u.active=1
 AND (u.role='admin' OR (u.role='teacher' AND EXISTS(SELECT 1 FROM teacher_classes tc WHERE tc.school_id=st.school_id AND tc.user_id=u.id AND tc.class_id=COALESCE(ev.from_class_id,st.class_id)))))
 BEGIN SELECT RAISE(ABORT,'constraint failed: attendance authorization changed'); END;

CREATE TRIGGER attendance_authorize_update BEFORE UPDATE ON attendance
 WHEN NOT EXISTS(
 SELECT 1 FROM students st JOIN users u ON u.school_id=st.school_id AND u.id=NEW.marked_by
 LEFT JOIN student_lifecycle_events ev ON ev.id=(SELECT e.id FROM student_lifecycle_events e WHERE e.school_id=st.school_id AND e.student_id=st.id AND e.effective_on>NEW.day ORDER BY e.effective_on LIMIT 1)
 WHERE st.school_id=NEW.school_id AND st.id=NEW.student_id AND st.admitted<=NEW.day
 AND COALESCE(ev.from_status,st.status)='active' AND u.active=1
 AND (u.role='admin' OR (u.role='teacher' AND EXISTS(SELECT 1 FROM teacher_classes tc WHERE tc.school_id=st.school_id AND tc.user_id=u.id AND tc.class_id=COALESCE(ev.from_class_id,st.class_id)))))
 BEGIN SELECT RAISE(ABORT,'constraint failed: attendance authorization changed'); END;

CREATE TRIGGER attendance_corrected AFTER UPDATE OF status ON attendance WHEN NEW.status<>OLD.status
 BEGIN INSERT INTO attendance_revisions VALUES(lower(hex(randomblob(16))),NEW.school_id,NEW.student_id,NEW.day,OLD.status,NEW.status,NEW.marked_by,NEW.updated_at,'Corrected'); END;

CREATE TRIGGER attendance_identity_immutable BEFORE UPDATE ON attendance
 WHEN NEW.school_id<>OLD.school_id OR NEW.student_id<>OLD.student_id OR NEW.day<>OLD.day
 BEGIN SELECT RAISE(ABORT,'constraint failed: attendance record identity is immutable'); END;

CREATE TRIGGER attendance_record_no_delete BEFORE DELETE ON attendance BEGIN SELECT RAISE(ABORT,'constraint failed: use an attendance correction'); END;

CREATE TRIGGER attendance_recorded AFTER INSERT ON attendance
 BEGIN INSERT INTO attendance_revisions VALUES(lower(hex(randomblob(16))),NEW.school_id,NEW.student_id,NEW.day,NULL,NEW.status,NEW.marked_by,NEW.updated_at,'Recorded'); END;

CREATE TRIGGER attendance_revision_immutable_delete BEFORE DELETE ON attendance_revisions BEGIN SELECT RAISE(ABORT,'constraint failed: attendance revision is immutable'); END;

CREATE TRIGGER attendance_revision_immutable_update BEFORE UPDATE ON attendance_revisions BEGIN SELECT RAISE(ABORT,'constraint failed: attendance revision is immutable'); END;

CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT,'constraint failed: audit event is immutable'); END;

CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT,'constraint failed: audit event is immutable'); END;

CREATE TRIGGER auth_write_check_discard AFTER INSERT ON auth_write_checks
 BEGIN DELETE FROM auth_write_checks WHERE rowid=NEW.rowid; END;

CREATE TRIGGER auth_write_check_session BEFORE INSERT ON auth_write_checks
 WHEN NOT EXISTS(SELECT 1 FROM sessions s JOIN users u ON u.id=s.user_id JOIN schools sc ON sc.id=u.school_id
 LEFT JOIN account_onboarding o ON o.school_id=u.school_id AND o.user_id=u.id
 WHERE s.token_hash=NEW.token_hash AND s.expires_at>CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)
 AND u.id=NEW.user_id AND u.school_id=NEW.school_id AND u.role=NEW.role AND u.student_id IS NEW.student_id
 AND u.active=1 AND sc.demo=1 AND COALESCE(o.requires_change,0)=0)
 BEGIN SELECT RAISE(ABORT,'constraint failed: write session or authorization changed'); END;

CREATE TRIGGER comm_ack_guard BEFORE INSERT ON comm_acknowledgements WHEN NOT EXISTS(SELECT 1 FROM comm_inbox_scope r JOIN comm_reads x ON x.school_id=r.school_id AND x.message_id=r.message_id AND x.user_id=r.user_id WHERE r.school_id=NEW.school_id AND r.message_id=NEW.message_id AND r.user_id=NEW.user_id AND r.ack_required=1)
 BEGIN SELECT RAISE(ABORT,'constraint failed: notice cannot be acknowledged'); END;

CREATE TRIGGER comm_acknowledgements_no_delete BEFORE DELETE ON comm_acknowledgements BEGIN SELECT RAISE(ABORT,'constraint failed: immutable communications record'); END;

CREATE TRIGGER comm_acknowledgements_no_update BEFORE UPDATE ON comm_acknowledgements BEGIN SELECT RAISE(ABORT,'constraint failed: immutable communications record'); END;

CREATE TRIGGER comm_case_close_guard BEFORE INSERT ON comm_case_closures WHEN NOT EXISTS(
 SELECT 1 FROM comm_case_status c JOIN comm_case_access a ON a.school_id=c.school_id AND a.case_id=c.id WHERE c.school_id=NEW.school_id AND c.id=NEW.case_id AND a.user_id=NEW.actor_id AND a.role IN('admin','parent') AND c.status='open')
 BEGIN SELECT RAISE(ABORT,'constraint failed: case close is not authorized'); END;

CREATE TRIGGER comm_case_closures_no_delete BEFORE DELETE ON comm_case_closures BEGIN SELECT RAISE(ABORT,'constraint failed: immutable communications record'); END;

CREATE TRIGGER comm_case_closures_no_update BEFORE UPDATE ON comm_case_closures BEGIN SELECT RAISE(ABORT,'constraint failed: immutable communications record'); END;

CREATE TRIGGER comm_case_create_guard BEFORE INSERT ON comm_cases WHEN NOT EXISTS(
 SELECT 1 FROM users u JOIN students s ON s.school_id=u.school_id AND s.id=u.student_id WHERE u.school_id=NEW.school_id AND u.id=NEW.parent_id AND u.active=1 AND u.role='parent' AND s.id=NEW.student_id AND s.status='active')
 BEGIN SELECT RAISE(ABORT,'constraint failed: case creation requires linked active parent'); END;

CREATE TRIGGER comm_case_post_guard BEFORE INSERT ON comm_case_posts WHEN NOT EXISTS(
 SELECT 1 FROM comm_case_status c JOIN comm_case_access a ON a.school_id=c.school_id AND a.case_id=c.id WHERE c.school_id=NEW.school_id AND c.id=NEW.case_id AND a.user_id=NEW.actor_id AND c.status='open')
 BEGIN SELECT RAISE(ABORT,'constraint failed: case closed or access changed'); END;

CREATE TRIGGER comm_case_posts_no_delete BEFORE DELETE ON comm_case_posts BEGIN SELECT RAISE(ABORT,'constraint failed: immutable communications record'); END;

CREATE TRIGGER comm_case_posts_no_update BEFORE UPDATE ON comm_case_posts BEGIN SELECT RAISE(ABORT,'constraint failed: immutable communications record'); END;

CREATE TRIGGER comm_cases_no_delete BEFORE DELETE ON comm_cases BEGIN SELECT RAISE(ABORT,'constraint failed: immutable communications record'); END;

CREATE TRIGGER comm_cases_no_update BEFORE UPDATE ON comm_cases BEGIN SELECT RAISE(ABORT,'constraint failed: immutable communications record'); END;

CREATE TRIGGER comm_decision_guard BEFORE INSERT ON comm_decisions BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM comm_message_status m JOIN users u ON u.school_id=m.school_id AND u.id=NEW.actor_id WHERE m.school_id=NEW.school_id AND m.id=NEW.message_id AND m.status='pending' AND u.active=1 AND ((NEW.decision='withdrawn' AND u.id=m.created_by) OR (NEW.decision IN('published','rejected') AND u.role='admin')))
 THEN RAISE(ABORT,'constraint failed: communication decision is not authorized') END;
 SELECT CASE WHEN NEW.decision='published' AND (NOT EXISTS(SELECT 1 FROM comm_message_valid v WHERE v.school_id=NEW.school_id AND v.id=NEW.message_id) OR
 (SELECT COUNT(*) FROM comm_eligible_recipients r WHERE r.school_id=NEW.school_id AND r.message_id=NEW.message_id) NOT BETWEEN 1 AND 2000 OR
 EXISTS(SELECT 1 FROM comm_messages m JOIN comm_message_status prior ON prior.school_id=m.school_id AND prior.kind=m.kind AND prior.source_id=m.source_id AND prior.id<>m.id WHERE m.school_id=NEW.school_id AND m.id=NEW.message_id AND m.kind<>'notice' AND prior.status='published' AND (m.kind<>'fee' OR date(prior.reviewed_at,'+5 hours')=date('now','+5 hours'))))
 THEN RAISE(ABORT,'constraint failed: source changed, duplicate alert or recipient count outside 1-2000') END;
 END;

CREATE TRIGGER comm_decision_publish AFTER INSERT ON comm_decisions WHEN NEW.decision='published' BEGIN
 INSERT INTO comm_recipients SELECT r.school_id,r.message_id,r.user_id,r.role,r.student_id,r.class_id,NEW.created_at FROM comm_eligible_recipients r WHERE r.school_id=NEW.school_id AND r.message_id=NEW.message_id;
 INSERT INTO comm_dispatch_seals SELECT NEW.school_id,NEW.message_id,COUNT(*) FROM comm_recipients WHERE school_id=NEW.school_id AND message_id=NEW.message_id;
 END;

CREATE TRIGGER comm_decisions_no_delete BEFORE DELETE ON comm_decisions BEGIN SELECT RAISE(ABORT,'constraint failed: immutable communications record'); END;

CREATE TRIGGER comm_decisions_no_update BEFORE UPDATE ON comm_decisions BEGIN SELECT RAISE(ABORT,'constraint failed: immutable communications record'); END;

CREATE TRIGGER comm_dispatch_seals_no_delete BEFORE DELETE ON comm_dispatch_seals BEGIN SELECT RAISE(ABORT,'constraint failed: immutable communications record'); END;

CREATE TRIGGER comm_dispatch_seals_no_update BEFORE UPDATE ON comm_dispatch_seals BEGIN SELECT RAISE(ABORT,'constraint failed: immutable communications record'); END;

CREATE TRIGGER comm_message_guard AFTER INSERT ON comm_messages BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM comm_message_valid v WHERE v.school_id=NEW.school_id AND v.id=NEW.id) THEN RAISE(ABORT,'constraint failed: communication source or audience is not authorized') END;
 SELECT CASE WHEN NEW.kind<>'notice' AND EXISTS(SELECT 1 FROM comm_message_status m WHERE m.school_id=NEW.school_id AND m.id<>NEW.id AND m.kind=NEW.kind AND m.source_id=NEW.source_id AND
 (m.status='pending' OR (m.status='published' AND (m.kind<>'fee' OR date(m.reviewed_at,'+5 hours')=date('now','+5 hours')))))
 THEN RAISE(ABORT,'constraint failed: duplicate source notification') END;
 END;

CREATE TRIGGER comm_messages_no_delete BEFORE DELETE ON comm_messages BEGIN SELECT RAISE(ABORT,'constraint failed: immutable communications record'); END;

CREATE TRIGGER comm_messages_no_update BEFORE UPDATE ON comm_messages BEGIN SELECT RAISE(ABORT,'constraint failed: immutable communications record'); END;

CREATE TRIGGER comm_read_guard BEFORE INSERT ON comm_reads WHEN NOT EXISTS(SELECT 1 FROM comm_inbox_scope r WHERE r.school_id=NEW.school_id AND r.message_id=NEW.message_id AND r.user_id=NEW.user_id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: notice is not available to this recipient'); END;

CREATE TRIGGER comm_reads_no_delete BEFORE DELETE ON comm_reads BEGIN SELECT RAISE(ABORT,'constraint failed: immutable communications record'); END;

CREATE TRIGGER comm_reads_no_update BEFORE UPDATE ON comm_reads BEGIN SELECT RAISE(ABORT,'constraint failed: immutable communications record'); END;

CREATE TRIGGER comm_recipient_guard BEFORE INSERT ON comm_recipients WHEN
 EXISTS(SELECT 1 FROM comm_dispatch_seals s WHERE s.school_id=NEW.school_id AND s.message_id=NEW.message_id) OR NOT EXISTS(SELECT 1 FROM comm_decisions d JOIN comm_eligible_recipients r ON r.school_id=d.school_id AND r.message_id=d.message_id WHERE d.school_id=NEW.school_id AND d.message_id=NEW.message_id AND d.decision='published' AND d.created_at=NEW.delivered_at AND r.user_id=NEW.user_id AND r.role=NEW.role AND r.student_id IS NEW.student_id AND r.class_id IS NEW.class_id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: invalid communication recipient'); END;

CREATE TRIGGER comm_recipients_no_delete BEFORE DELETE ON comm_recipients BEGIN SELECT RAISE(ABORT,'constraint failed: immutable communications record'); END;

CREATE TRIGGER comm_recipients_no_update BEFORE UPDATE ON comm_recipients BEGIN SELECT RAISE(ABORT,'constraint failed: immutable communications record'); END;

CREATE TRIGGER comm_retraction_guard BEFORE INSERT ON comm_retractions WHEN
 NOT EXISTS(SELECT 1 FROM comm_message_status m JOIN users u ON u.school_id=m.school_id AND u.id=NEW.actor_id WHERE m.school_id=NEW.school_id AND m.id=NEW.message_id AND m.status='published' AND u.active=1 AND u.role='admin')
 BEGIN SELECT RAISE(ABORT,'constraint failed: only administration can retract a published notice'); END;

CREATE TRIGGER comm_retractions_no_delete BEFORE DELETE ON comm_retractions BEGIN SELECT RAISE(ABORT,'constraint failed: immutable communications record'); END;

CREATE TRIGGER comm_retractions_no_update BEFORE UPDATE ON comm_retractions BEGIN SELECT RAISE(ABORT,'constraint failed: immutable communications record'); END;

CREATE TRIGGER exam_create_draft BEFORE INSERT ON exams WHEN NEW.published<>0
 BEGIN SELECT RAISE(ABORT,'constraint failed: assessment must be created as draft'); END;

CREATE TRIGGER exam_draft_identity BEFORE UPDATE ON exams
 WHEN NEW.id<>OLD.id OR NEW.school_id<>OLD.school_id OR ((NEW.class_id<>OLD.class_id OR NEW.date<>OLD.date) AND EXISTS(
 SELECT 1 FROM exam_subjects es JOIN marks m ON m.school_id=es.school_id AND m.subject_id=es.id WHERE es.school_id=OLD.school_id AND es.exam_id=OLD.id))
 BEGIN SELECT RAISE(ABORT,'constraint failed: assessment identity or marked roster is immutable'); END;

CREATE TRIGGER exam_publication_complete BEFORE UPDATE OF published ON exams
 WHEN NEW.published=1 AND OLD.published=0 AND (
 NOT EXISTS(SELECT 1 FROM exam_subjects es WHERE es.school_id=NEW.school_id AND es.exam_id=NEW.id)
 OR NOT EXISTS(SELECT 1 FROM students st LEFT JOIN student_lifecycle_events l ON l.id=(SELECT e.id FROM student_lifecycle_events e WHERE e.school_id=st.school_id AND e.student_id=st.id AND e.effective_on>NEW.date ORDER BY e.effective_on LIMIT 1)
 WHERE st.school_id=NEW.school_id AND st.admitted<=NEW.date AND COALESCE(l.from_class_id,st.class_id)=NEW.class_id AND COALESCE(l.from_status,st.status)='active')
 OR EXISTS(SELECT 1 FROM students st LEFT JOIN student_lifecycle_events l ON l.id=(SELECT e.id FROM student_lifecycle_events e WHERE e.school_id=st.school_id AND e.student_id=st.id AND e.effective_on>NEW.date ORDER BY e.effective_on LIMIT 1)
 JOIN exam_subjects es ON es.school_id=NEW.school_id AND es.exam_id=NEW.id
 WHERE st.school_id=NEW.school_id AND st.admitted<=NEW.date AND COALESCE(l.from_class_id,st.class_id)=NEW.class_id AND COALESCE(l.from_status,st.status)='active'
 AND NOT EXISTS(SELECT 1 FROM marks m WHERE m.school_id=NEW.school_id AND m.subject_id=es.id AND m.student_id=st.id)))
 BEGIN SELECT RAISE(ABORT,'constraint failed: incomplete assessment'); END;

CREATE TRIGGER exam_published_immutable_delete BEFORE DELETE ON exams WHEN OLD.published=1
 BEGIN SELECT RAISE(ABORT,'constraint failed: published assessment is immutable'); END;

CREATE TRIGGER exam_published_immutable_update BEFORE UPDATE ON exams WHEN OLD.published=1
 BEGIN SELECT RAISE(ABORT,'constraint failed: published assessment is immutable'); END;

CREATE TRIGGER exam_subject_draft_delete BEFORE DELETE ON exam_subjects
 WHEN EXISTS(SELECT 1 FROM exams e WHERE e.school_id=OLD.school_id AND e.id=OLD.exam_id AND e.published=1)
 BEGIN SELECT RAISE(ABORT,'constraint failed: published subjects are immutable'); END;

CREATE TRIGGER exam_subject_draft_insert BEFORE INSERT ON exam_subjects
 WHEN EXISTS(SELECT 1 FROM exams e WHERE e.school_id=NEW.school_id AND e.id=NEW.exam_id AND e.published=1)
 BEGIN SELECT RAISE(ABORT,'constraint failed: published subjects are immutable'); END;

CREATE TRIGGER exam_subject_draft_update BEFORE UPDATE ON exam_subjects
 WHEN NEW.id<>OLD.id OR NEW.school_id<>OLD.school_id OR NEW.exam_id<>OLD.exam_id
 OR EXISTS(SELECT 1 FROM exams e WHERE e.school_id=OLD.school_id AND e.id=OLD.exam_id AND e.published=1)
 OR EXISTS(SELECT 1 FROM marks m WHERE m.school_id=OLD.school_id AND m.subject_id=OLD.id AND m.obtained>NEW.total)
 BEGIN SELECT RAISE(ABORT,'constraint failed: subject is immutable or total is below existing marks'); END;

CREATE TRIGGER finance_adjustment_date BEFORE INSERT ON finance_fee_adjustments WHEN NEW.posted_on<(SELECT month||'-01' FROM challans WHERE school_id=NEW.school_id AND id=NEW.challan_id) OR EXISTS(SELECT 1 FROM finance_period_closures c WHERE c.school_id=NEW.school_id AND substr(NEW.posted_on,1,7)<=c.closed_through) BEGIN SELECT RAISE(ABORT,'constraint failed: financial period is closed or adjustment precedes bill'); END;

CREATE TRIGGER finance_apply_bank_finalize AFTER INSERT ON finance_approval_decisions WHEN NEW.decision='approved' AND EXISTS(SELECT 1 FROM finance_approval_requests r WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id AND r.kind='bank_finalize') BEGIN INSERT INTO finance_bank_resolutions SELECT r.school_id,json_extract(r.payload,'$.target_id'),'finalized',NEW.decided_by,NEW.reason,NEW.decided_at FROM finance_approval_requests r WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id; END;

CREATE TRIGGER finance_apply_fee_credit AFTER INSERT ON finance_approval_decisions WHEN NEW.decision='approved' AND EXISTS(SELECT 1 FROM finance_approval_requests r WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id AND r.kind='fee_credit') BEGIN INSERT INTO finance_fee_adjustments SELECT r.id,r.school_id,json_extract(r.payload,'$.target_id'),'CN-'||upper(replace(r.id,'-','')),json_extract(r.payload,'$.posted_on'),json_extract(r.payload,'$.amount'),json_extract(r.payload,'$.reason'),NEW.decided_by,NEW.decided_at FROM finance_approval_requests r WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id; END;

CREATE TRIGGER finance_apply_fee_debit AFTER INSERT ON finance_approval_decisions WHEN NEW.decision='approved' AND EXISTS(SELECT 1 FROM finance_approval_requests r WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id AND r.kind='fee_debit') BEGIN INSERT INTO finance_fee_adjustments SELECT r.id,r.school_id,json_extract(r.payload,'$.target_id'),'DN-'||upper(replace(r.id,'-','')),json_extract(r.payload,'$.posted_on'),-json_extract(r.payload,'$.amount'),json_extract(r.payload,'$.reason'),NEW.decided_by,NEW.decided_at FROM finance_approval_requests r WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id; END;

CREATE TRIGGER finance_apply_operational AFTER INSERT ON finance_approval_decisions WHEN NEW.decision='approved' AND EXISTS(SELECT 1 FROM finance_approval_requests r WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id AND r.kind='voucher' AND json_extract(r.payload,'$.workflow') IS NOT NULL)
 BEGIN INSERT INTO finance_operations SELECT r.id,r.school_id,json_extract(r.payload,'$.workflow'),json_extract(r.payload,'$.target_id'),json_extract(r.payload,'$.related_id'),json_extract(r.payload,'$.period'),json_extract(r.payload,'$.posted_on'),json_extract(r.payload,'$.amount'),json_extract(r.payload,'$.account'),json_extract(r.payload,'$.reference'),json_extract(r.payload,'$.reason'),NEW.decided_by,NEW.decided_at FROM finance_approval_requests r WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id; END;

CREATE TRIGGER finance_apply_period_close AFTER INSERT ON finance_approval_decisions WHEN NEW.decision='approved' AND EXISTS(SELECT 1 FROM finance_approval_requests r WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id AND r.kind='period_close') BEGIN INSERT INTO finance_period_closures SELECT r.id,r.school_id,json_extract(r.payload,'$.month'),json_extract(r.payload,'$.reason'),NEW.decided_by,NEW.decided_at FROM finance_approval_requests r WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id; END;

CREATE TRIGGER finance_apply_receipt_reverse AFTER INSERT ON finance_approval_decisions WHEN NEW.decision='approved' AND EXISTS(SELECT 1 FROM finance_approval_requests r WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id AND r.kind='receipt_reverse') BEGIN INSERT INTO finance_payment_reversals SELECT r.id,r.school_id,json_extract(r.payload,'$.target_id'),'RV-'||upper(replace(r.id,'-','')),json_extract(r.payload,'$.posted_on'),json_extract(r.payload,'$.reason'),NEW.decided_by,NEW.decided_at FROM finance_approval_requests r WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id; END;

CREATE TRIGGER finance_apply_voucher AFTER INSERT ON finance_approval_decisions WHEN NEW.decision='approved' AND EXISTS(SELECT 1 FROM finance_approval_requests r WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id AND r.kind='voucher' AND json_extract(r.payload,'$.workflow') IS NULL) BEGIN INSERT INTO finance_vouchers SELECT r.id,r.school_id,r.request_key,'JV-'||upper(replace(r.id,'-','')),json_extract(r.payload,'$.posted_on'),json_extract(r.payload,'$.debit_account'),json_extract(r.payload,'$.credit_account'),json_extract(r.payload,'$.amount'),json_extract(r.payload,'$.description'),json_extract(r.payload,'$.reference'),NEW.decided_by,NEW.decided_at FROM finance_approval_requests r WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id; END;

CREATE TRIGGER finance_apply_voucher_reverse AFTER INSERT ON finance_approval_decisions WHEN NEW.decision='approved' AND EXISTS(SELECT 1 FROM finance_approval_requests r WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id AND r.kind='voucher_reverse') BEGIN INSERT INTO finance_voucher_reversals SELECT r.id,r.school_id,json_extract(r.payload,'$.target_id'),'RV-'||upper(replace(r.id,'-','')),json_extract(r.payload,'$.posted_on'),json_extract(r.payload,'$.reason'),NEW.decided_by,NEW.decided_at FROM finance_approval_requests r WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id; END;

CREATE TRIGGER finance_approval_close_guard BEFORE INSERT ON finance_period_closures WHEN EXISTS(SELECT 1 FROM finance_control_policy WHERE school_id=NEW.school_id) AND (EXISTS(SELECT 1 FROM finance_receipt_balance_violations WHERE school_id=NEW.school_id) OR EXISTS(SELECT 1 FROM finance_period_closures WHERE school_id=NEW.school_id AND closed_through>=NEW.closed_through) OR EXISTS(SELECT 1 FROM finance_bank_book b WHERE b.school_id=NEW.school_id AND substr(b.posted_on,1,7)<=NEW.closed_through AND substr(b.posted_on,1,7)>COALESCE((SELECT MAX(closed_through) FROM finance_period_closures WHERE school_id=NEW.school_id),'0000-00') AND NOT EXISTS(SELECT 1 FROM finance_bank_status s WHERE s.school_id=NEW.school_id AND s.month=substr(b.posted_on,1,7) AND s.status='finalized')) OR EXISTS(SELECT 1 FROM finance_approval_requests r WHERE r.school_id=NEW.school_id AND r.kind NOT IN('period_close','bank_finalize') AND substr(json_extract(r.payload,'$.posted_on'),1,7)<=NEW.closed_through AND NOT EXISTS(SELECT 1 FROM finance_approval_decisions d WHERE d.school_id=r.school_id AND d.request_id=r.id))) BEGIN SELECT RAISE(ABORT,'constraint failed: open financial exceptions or pending approvals'); END;

CREATE TRIGGER finance_approval_decisions_no_delete BEFORE DELETE ON finance_approval_decisions BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_approval_decisions_no_update BEFORE UPDATE ON finance_approval_decisions BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_approval_requests_no_delete BEFORE DELETE ON finance_approval_requests BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_approval_requests_no_update BEFORE UPDATE ON finance_approval_requests BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_approval_required_finance_fee_adjustments BEFORE INSERT ON finance_fee_adjustments WHEN EXISTS(SELECT 1 FROM finance_control_policy WHERE school_id=NEW.school_id) AND NOT EXISTS(SELECT 1 FROM finance_approval_decisions d JOIN finance_approval_requests r ON r.school_id=d.school_id AND r.id=d.request_id WHERE r.school_id=NEW.school_id AND r.id=NEW.id AND r.kind IN('fee_credit','fee_debit') AND d.decision='approved' AND d.decided_by=NEW.actor_id) BEGIN SELECT RAISE(ABORT,'constraint failed: independent finance approval required'); END;

CREATE TRIGGER finance_approval_required_finance_payment_reversals BEFORE INSERT ON finance_payment_reversals WHEN EXISTS(SELECT 1 FROM finance_control_policy WHERE school_id=NEW.school_id) AND NOT EXISTS(SELECT 1 FROM finance_approval_decisions d JOIN finance_approval_requests r ON r.school_id=d.school_id AND r.id=d.request_id WHERE r.school_id=NEW.school_id AND r.id=NEW.id AND r.kind IN('receipt_reverse') AND d.decision='approved' AND d.decided_by=NEW.reversed_by) BEGIN SELECT RAISE(ABORT,'constraint failed: independent finance approval required'); END;

CREATE TRIGGER finance_approval_required_finance_period_closures BEFORE INSERT ON finance_period_closures WHEN EXISTS(SELECT 1 FROM finance_control_policy WHERE school_id=NEW.school_id) AND NOT EXISTS(SELECT 1 FROM finance_approval_decisions d JOIN finance_approval_requests r ON r.school_id=d.school_id AND r.id=d.request_id WHERE r.school_id=NEW.school_id AND r.id=NEW.id AND r.kind IN('period_close') AND d.decision='approved' AND d.decided_by=NEW.closed_by) BEGIN SELECT RAISE(ABORT,'constraint failed: independent finance approval required'); END;

CREATE TRIGGER finance_approval_required_finance_voucher_reversals BEFORE INSERT ON finance_voucher_reversals WHEN EXISTS(SELECT 1 FROM finance_control_policy WHERE school_id=NEW.school_id) AND NOT EXISTS(SELECT 1 FROM finance_approval_decisions d JOIN finance_approval_requests r ON r.school_id=d.school_id AND r.id=d.request_id WHERE r.school_id=NEW.school_id AND r.id=NEW.id AND r.kind IN('voucher_reverse') AND d.decision='approved' AND d.decided_by=NEW.reversed_by) BEGIN SELECT RAISE(ABORT,'constraint failed: independent finance approval required'); END;

CREATE TRIGGER finance_approval_required_finance_vouchers BEFORE INSERT ON finance_vouchers WHEN EXISTS(SELECT 1 FROM finance_control_policy WHERE school_id=NEW.school_id) AND NOT EXISTS(SELECT 1 FROM finance_approval_decisions d JOIN finance_approval_requests r ON r.school_id=d.school_id AND r.id=d.request_id WHERE r.school_id=NEW.school_id AND r.id=NEW.id AND r.kind IN('voucher') AND d.decision='approved' AND d.decided_by=NEW.created_by) BEGIN SELECT RAISE(ABORT,'constraint failed: independent finance approval required'); END;

CREATE TRIGGER finance_bank_deferred_no_delete BEFORE DELETE ON finance_bank_deferred BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_bank_deferred_no_update BEFORE UPDATE ON finance_bank_deferred BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_bank_deferred_validate BEFORE INSERT ON finance_bank_deferred WHEN NOT EXISTS(SELECT 1 FROM finance_bank_eligible b JOIN users u ON u.school_id=b.school_id AND u.id=NEW.created_by WHERE b.school_id=NEW.school_id AND b.statement_id=NEW.statement_id AND b.event_id=NEW.event_id AND b.amount=NEW.amount AND u.active=1 AND u.role IN('admin','accountant') AND NOT EXISTS(SELECT 1 FROM finance_bank_resolutions r WHERE r.school_id=b.school_id AND r.statement_id=b.statement_id) AND NOT EXISTS(SELECT 1 FROM finance_bank_matches m JOIN finance_bank_lines l ON l.school_id=m.school_id AND l.id=m.line_id WHERE m.school_id=b.school_id AND m.event_id=b.event_id AND l.statement_id=b.statement_id))
 BEGIN SELECT RAISE(ABORT,'constraint failed: invalid deferred bank event'); END;

CREATE TRIGGER finance_bank_finalize_approval BEFORE INSERT ON finance_bank_resolutions WHEN NEW.status='finalized' AND NOT EXISTS(SELECT 1 FROM finance_approval_decisions d JOIN finance_approval_requests r ON r.school_id=d.school_id AND r.id=d.request_id WHERE r.school_id=NEW.school_id AND r.kind='bank_finalize' AND json_extract(r.payload,'$.target_id')=NEW.statement_id AND d.decision='approved' AND d.decided_by=NEW.actor_id) BEGIN SELECT RAISE(ABORT,'constraint failed: bank approval required'); END;

CREATE TRIGGER finance_bank_line_validate BEFORE INSERT ON finance_bank_lines WHEN NOT EXISTS(SELECT 1 FROM finance_bank_status s WHERE s.school_id=NEW.school_id AND s.id=NEW.statement_id AND s.status='draft' AND substr(NEW.entry_on,1,7)=s.month) BEGIN SELECT RAISE(ABORT,'constraint failed: invalid bank line'); END;

CREATE TRIGGER finance_bank_lines_no_delete BEFORE DELETE ON finance_bank_lines BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_bank_lines_no_update BEFORE UPDATE ON finance_bank_lines BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_bank_lock_receipt BEFORE INSERT ON payments WHEN NEW.method='Bank transfer' AND NOT EXISTS(SELECT 1 FROM payments WHERE id=NEW.id) AND EXISTS(SELECT 1 FROM finance_bank_status s WHERE s.school_id=NEW.school_id AND s.status='finalized' AND substr(NEW.paid_on,1,7)<=s.month) BEGIN SELECT RAISE(ABORT,'constraint failed: bank reconciliation is locked'); END;

CREATE TRIGGER finance_bank_lock_receipt_rev BEFORE INSERT ON finance_payment_reversals WHEN EXISTS(SELECT 1 FROM payments p WHERE p.school_id=NEW.school_id AND p.id=NEW.payment_id AND p.method='Bank transfer') AND NOT EXISTS(SELECT 1 FROM finance_payment_reversals WHERE school_id=NEW.school_id AND payment_id=NEW.payment_id) AND EXISTS(SELECT 1 FROM finance_bank_status s WHERE s.school_id=NEW.school_id AND s.status='finalized' AND substr(NEW.reversed_on,1,7)<=s.month) BEGIN SELECT RAISE(ABORT,'constraint failed: bank reconciliation is locked'); END;

CREATE TRIGGER finance_bank_lock_voucher BEFORE INSERT ON finance_vouchers WHEN (NEW.debit_account='bank' OR NEW.credit_account='bank') AND NOT EXISTS(SELECT 1 FROM finance_vouchers WHERE school_id=NEW.school_id AND request_id=NEW.request_id) AND EXISTS(SELECT 1 FROM finance_bank_status s WHERE s.school_id=NEW.school_id AND s.status='finalized' AND substr(NEW.posted_on,1,7)<=s.month) BEGIN SELECT RAISE(ABORT,'constraint failed: bank reconciliation is locked'); END;

CREATE TRIGGER finance_bank_lock_voucher_rev BEFORE INSERT ON finance_voucher_reversals WHEN EXISTS(SELECT 1 FROM finance_vouchers p WHERE p.school_id=NEW.school_id AND p.id=NEW.voucher_id AND (p.debit_account='bank' OR p.credit_account='bank')) AND NOT EXISTS(SELECT 1 FROM finance_voucher_reversals WHERE school_id=NEW.school_id AND voucher_id=NEW.voucher_id) AND EXISTS(SELECT 1 FROM finance_bank_status s WHERE s.school_id=NEW.school_id AND s.status='finalized' AND substr(NEW.reversed_on,1,7)<=s.month) BEGIN SELECT RAISE(ABORT,'constraint failed: bank reconciliation is locked'); END;

CREATE TRIGGER finance_bank_match_validate BEFORE INSERT ON finance_bank_matches WHEN NOT EXISTS(SELECT 1 FROM finance_bank_lines l JOIN finance_bank_statements s ON s.school_id=l.school_id AND s.id=l.statement_id JOIN finance_bank_eligible b ON b.school_id=l.school_id AND b.statement_id=s.id AND b.event_id=NEW.event_id JOIN users u ON u.school_id=NEW.school_id AND u.id=NEW.matched_by
 WHERE l.school_id=NEW.school_id AND l.id=NEW.line_id AND l.amount=b.amount AND u.active=1 AND u.role IN('admin','accountant') AND NOT EXISTS(SELECT 1 FROM finance_bank_resolutions r WHERE r.school_id=s.school_id AND r.statement_id=s.id) AND NOT EXISTS(SELECT 1 FROM finance_bank_deferred d WHERE d.school_id=s.school_id AND d.statement_id=s.id AND d.event_id=b.event_id))
 OR EXISTS(SELECT 1 FROM finance_bank_matches m JOIN finance_bank_lines l ON l.school_id=m.school_id AND l.id=m.line_id LEFT JOIN finance_bank_resolutions r ON r.school_id=l.school_id AND r.statement_id=l.statement_id WHERE m.school_id=NEW.school_id AND m.event_id=NEW.event_id AND COALESCE(r.status,'draft')<>'void')
 BEGIN SELECT RAISE(ABORT,'constraint failed: invalid or duplicate bank match'); END;

CREATE TRIGGER finance_bank_matches_no_delete BEFORE DELETE ON finance_bank_matches BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_bank_matches_no_update BEFORE UPDATE ON finance_bank_matches BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_bank_resolutions_no_delete BEFORE DELETE ON finance_bank_resolutions BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_bank_resolutions_no_update BEFORE UPDATE ON finance_bank_resolutions BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_bank_resolve_validate BEFORE INSERT ON finance_bank_resolutions WHEN NOT EXISTS(SELECT 1 FROM finance_bank_status s JOIN users u ON u.school_id=s.school_id AND u.id=NEW.actor_id WHERE s.school_id=NEW.school_id AND s.id=NEW.statement_id AND s.status='draft' AND u.active=1 AND u.role='admin' AND (NEW.status='void' OR (s.created_by<>NEW.actor_id AND s.line_count=s.matched_count AND s.opening+s.line_total=s.closing AND ((s.previous_month IS NULL AND s.opening=s.book_opening) OR (s.previous_month=strftime('%Y-%m',date(s.month||'-01','-1 month')) AND s.opening=s.previous_closing)) AND s.closing+s.deferred_total=s.book_closing AND s.unmatched_book=s.deferred_count
 AND NOT EXISTS(SELECT 1 FROM finance_bank_deferred d WHERE d.school_id=s.school_id AND d.statement_id=s.id AND NOT EXISTS(SELECT 1 FROM finance_bank_eligible e WHERE e.school_id=d.school_id AND e.statement_id=d.statement_id AND e.event_id=d.event_id AND e.amount=d.amount))
 AND NOT EXISTS(SELECT 1 FROM finance_bank_lines l JOIN finance_bank_matches m ON m.school_id=l.school_id AND m.line_id=l.id WHERE l.school_id=s.school_id AND l.statement_id=s.id AND NOT EXISTS(SELECT 1 FROM finance_bank_eligible e WHERE e.school_id=l.school_id AND e.statement_id=l.statement_id AND e.event_id=m.event_id AND e.amount=l.amount))
 AND (s.previous_month IS NOT NULL OR NOT EXISTS(SELECT 1 FROM finance_bank_book b WHERE b.school_id=s.school_id AND substr(b.posted_on,1,7)<s.month AND substr(b.posted_on,1,7)>COALESCE((SELECT MAX(closed_through) FROM finance_period_closures WHERE school_id=s.school_id),'0000-00')))
 AND NOT EXISTS(SELECT 1 FROM finance_bank_statements later JOIN finance_bank_resolutions x ON x.school_id=later.school_id AND x.statement_id=later.id WHERE later.school_id=s.school_id AND later.month>s.month AND x.status='finalized')))) BEGIN SELECT RAISE(ABORT,'constraint failed: bank statement is not fully reconciled or independent approval required'); END;

CREATE TRIGGER finance_bank_statement_unique BEFORE INSERT ON finance_bank_statements WHEN EXISTS(SELECT 1 FROM finance_bank_status s WHERE s.school_id=NEW.school_id AND s.month=NEW.month AND s.status<>'void') BEGIN SELECT RAISE(ABORT,'constraint failed: bank statement exists'); END;

CREATE TRIGGER finance_bank_statements_no_delete BEFORE DELETE ON finance_bank_statements BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_bank_statements_no_update BEFORE UPDATE ON finance_bank_statements BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_challan_no_delete BEFORE DELETE ON challans BEGIN SELECT RAISE(ABORT,'constraint failed: challan is immutable'); END;

CREATE TRIGGER finance_challan_no_update BEFORE UPDATE ON challans BEGIN SELECT RAISE(ABORT,'constraint failed: challan is immutable'); END;

CREATE TRIGGER finance_close_immutable_delete BEFORE DELETE ON finance_period_closures BEGIN SELECT RAISE(ABORT,'constraint failed: finance period closure is immutable'); END;

CREATE TRIGGER finance_close_immutable_update BEFORE UPDATE ON finance_period_closures BEGIN SELECT RAISE(ABORT,'constraint failed: finance period closure is immutable'); END;

CREATE TRIGGER finance_close_source_integrity BEFORE INSERT ON finance_period_closures
 WHEN EXISTS(
 WITH source_entries AS MATERIALIZED (
  SELECT event_id,posted_on,amount,fee_billed,fee_settled FROM finance_source_manifest WHERE school_id=NEW.school_id AND posted_on<=NEW.closed_through||'-31'
 ), journal_entries AS MATERIALIZED (
  SELECT event_id,posted_on,amount,debit_account,credit_account FROM finance_journal WHERE school_id=NEW.school_id AND posted_on<=NEW.closed_through||'-31'
 ), source AS (
  SELECT COUNT(*) n,COALESCE(SUM(amount),0) volume,COALESCE(SUM(fee_billed-fee_settled),0) receivable
  FROM source_entries
 ), ledger AS (
  SELECT COUNT(*) n,COALESCE(SUM(amount),0) volume,COUNT(DISTINCT event_id) distinct_n,
   COALESCE(SUM(CASE WHEN debit_account='receivable' THEN amount WHEN credit_account='receivable' THEN -amount ELSE 0 END),0) receivable,
   COALESCE(SUM(CASE WHEN credit_account='trade-payable' THEN amount WHEN debit_account='trade-payable' THEN -amount ELSE 0 END),0) supplier,
   COALESCE(SUM(CASE WHEN credit_account='salary-payable' THEN amount WHEN debit_account='salary-payable' THEN -amount ELSE 0 END),0) salary,
   COALESCE(SUM(CASE WHEN credit_account='advances' THEN amount WHEN debit_account='advances' THEN -amount ELSE 0 END),0) advances,
   COALESCE(SUM(CASE WHEN amount<=0 OR debit_account IS NULL OR credit_account IS NULL OR debit_account=credit_account
    OR debit_account NOT IN('cash','bank','clearing','receivable','other-assets','equipment','payables','trade-payable','salary-payable','advances','equity','fee-income','concessions','other-income','salary','rent','utilities','supplies','maintenance','other-expense')
    OR credit_account NOT IN('cash','bank','clearing','receivable','other-assets','equipment','payables','trade-payable','salary-payable','advances','equity','fee-income','concessions','other-income','salary','rent','utilities','supplies','maintenance','other-expense') THEN 1 ELSE 0 END),0) invalid
  FROM journal_entries
 ), obligations AS (
  SELECT
   COALESCE(SUM(CASE WHEN o.kind='supplier_bill' OR (o.kind='obligation_debit' AND root.kind='supplier_bill') THEN o.amount WHEN o.kind IN('obligation_pay','obligation_credit') AND root.kind='supplier_bill' THEN -o.amount ELSE 0 END),0) supplier,
   COALESCE(SUM(CASE WHEN o.kind='salary_accrue' OR (o.kind='obligation_debit' AND root.kind='salary_accrue') THEN o.amount WHEN o.kind IN('obligation_pay','obligation_credit') AND root.kind='salary_accrue' THEN -o.amount ELSE 0 END),0) salary,
   COALESCE(SUM(CASE WHEN o.kind='advance_receive' THEN o.amount WHEN o.kind IN('advance_apply','advance_refund') THEN -o.amount ELSE 0 END),0) advances
  FROM finance_operations o LEFT JOIN finance_operations root ON root.school_id=o.school_id AND root.id=o.target_id WHERE o.school_id=NEW.school_id AND o.posted_on<=NEW.closed_through||'-31'
 ) SELECT 1 FROM source s CROSS JOIN ledger l CROSS JOIN obligations o
 WHERE s.n<>l.n OR s.volume<>l.volume OR s.receivable<>l.receivable OR l.n<>l.distinct_n OR l.invalid<>0
 OR o.supplier<>l.supplier OR o.salary<>l.salary OR o.advances<>l.advances
 OR EXISTS(SELECT 1 FROM source_entries s2 WHERE NOT EXISTS(SELECT 1 FROM journal_entries j2 WHERE j2.event_id=s2.event_id AND j2.posted_on=s2.posted_on AND j2.amount=s2.amount))
 )
 BEGIN SELECT RAISE(ABORT,'constraint failed: source ledger integrity mismatch'); END;

CREATE TRIGGER finance_closed_challan BEFORE INSERT ON challans
 WHEN EXISTS(SELECT 1 FROM finance_period_closures c WHERE c.school_id=NEW.school_id AND NEW.month<=c.closed_through) AND NOT EXISTS(SELECT 1 FROM challans ch WHERE ch.school_id=NEW.school_id AND ch.student_id=NEW.student_id AND ch.month=NEW.month)
 BEGIN SELECT RAISE(ABORT,'constraint failed: financial period is closed'); END;

CREATE TRIGGER finance_closed_payment BEFORE INSERT ON payments
 WHEN EXISTS(SELECT 1 FROM finance_period_closures c WHERE c.school_id=NEW.school_id AND substr(NEW.paid_on,1,7)<=c.closed_through) AND NOT EXISTS(SELECT 1 FROM payments p WHERE p.id=NEW.id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: financial period is closed'); END;

CREATE TRIGGER finance_closed_receipt_rev BEFORE INSERT ON finance_payment_reversals
 WHEN EXISTS(SELECT 1 FROM finance_period_closures c WHERE c.school_id=NEW.school_id AND substr(NEW.reversed_on,1,7)<=c.closed_through) AND NOT EXISTS(SELECT 1 FROM finance_payment_reversals r WHERE r.school_id=NEW.school_id AND r.payment_id=NEW.payment_id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: financial period is closed'); END;

CREATE TRIGGER finance_closed_voucher BEFORE INSERT ON finance_vouchers
 WHEN EXISTS(SELECT 1 FROM finance_period_closures c WHERE c.school_id=NEW.school_id AND substr(NEW.posted_on,1,7)<=c.closed_through) AND NOT EXISTS(SELECT 1 FROM finance_vouchers v WHERE v.school_id=NEW.school_id AND v.request_id=NEW.request_id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: financial period is closed'); END;

CREATE TRIGGER finance_closed_voucher_rev BEFORE INSERT ON finance_voucher_reversals
 WHEN EXISTS(SELECT 1 FROM finance_period_closures c WHERE c.school_id=NEW.school_id AND substr(NEW.reversed_on,1,7)<=c.closed_through) AND NOT EXISTS(SELECT 1 FROM finance_voucher_reversals r WHERE r.school_id=NEW.school_id AND r.voucher_id=NEW.voucher_id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: financial period is closed'); END;

CREATE TRIGGER finance_control_policy_no_delete BEFORE DELETE ON finance_control_policy BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_control_policy_no_update BEFORE UPDATE ON finance_control_policy BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_credit_historical_cap BEFORE INSERT ON finance_fee_adjustments WHEN NEW.amount>0 AND EXISTS(SELECT 1 FROM challans c WHERE c.school_id=NEW.school_id AND c.id=NEW.challan_id
 AND NEW.amount+MAX(COALESCE((SELECT SUM(e.amount) FROM finance_bill_events e WHERE e.school_id=c.school_id AND e.challan_id=c.id AND e.event_on<=NEW.posted_on),0),
 COALESCE((SELECT MAX(r.net) FROM finance_receipt_daily_running r WHERE r.school_id=c.school_id AND r.challan_id=c.id AND r.paid_on>=NEW.posted_on),COALESCE((SELECT SUM(e.amount) FROM finance_bill_events e WHERE e.school_id=c.school_id AND e.challan_id=c.id AND e.event_on<=NEW.posted_on),0)))>c.gross-c.concession)
 BEGIN SELECT RAISE(ABORT,'constraint failed: payment exceeds historical balance'); END;

CREATE TRIGGER finance_decision_authorize BEFORE INSERT ON finance_approval_decisions
 WHEN NOT EXISTS(SELECT 1 FROM finance_approval_requests r JOIN users maker ON maker.school_id=r.school_id AND maker.id=r.created_by JOIN users checker ON checker.school_id=r.school_id AND checker.id=NEW.decided_by
 WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id AND r.created_by<>NEW.decided_by AND checker.active=1 AND checker.role='admin' AND (NEW.decision='rejected' OR (maker.active=1 AND maker.role IN('admin','accountant'))))
 BEGIN SELECT RAISE(ABORT,'constraint failed: independent active administrator required'); END;

CREATE TRIGGER finance_fee_adjustments_no_delete BEFORE DELETE ON finance_fee_adjustments BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_fee_adjustments_no_update BEFORE UPDATE ON finance_fee_adjustments BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_operation_guard BEFORE INSERT ON finance_operations BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM finance_approval_decisions d JOIN finance_approval_requests r ON r.school_id=d.school_id AND r.id=d.request_id WHERE r.school_id=NEW.school_id AND r.id=NEW.id AND r.kind='voucher' AND d.decision='approved' AND d.decided_by=NEW.actor_id AND json_extract(r.payload,'$.workflow')=NEW.kind AND json_extract(r.payload,'$.amount')=NEW.amount AND json_extract(r.payload,'$.target_id')=NEW.target_id AND json_extract(r.payload,'$.related_id')=NEW.related_id AND json_extract(r.payload,'$.period')=NEW.period AND json_extract(r.payload,'$.posted_on')=NEW.posted_on AND json_extract(r.payload,'$.account')=NEW.account AND json_extract(r.payload,'$.reference')=NEW.reference AND json_extract(r.payload,'$.reason')=NEW.reason) THEN RAISE(ABORT,'constraint failed: independent finance approval required') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM finance_period_closures c WHERE c.school_id=NEW.school_id AND substr(NEW.posted_on,1,7)<=c.closed_through) THEN RAISE(ABORT,'constraint failed: financial period is closed') END;
 SELECT CASE WHEN NEW.account='bank' AND NEW.kind IN('obligation_pay','advance_receive','advance_refund','fee_refund') AND EXISTS(SELECT 1 FROM finance_bank_statements s JOIN finance_bank_resolutions r ON r.school_id=s.school_id AND r.statement_id=s.id WHERE s.school_id=NEW.school_id AND r.status='finalized' AND substr(NEW.posted_on,1,7)<=s.month) THEN RAISE(ABORT,'constraint failed: bank reconciliation is locked') END;
 SELECT CASE WHEN NEW.kind='salary_accrue' AND (NEW.account<>'salary' OR NEW.period<>substr(NEW.posted_on,1,7) OR NOT EXISTS(SELECT 1 FROM staff_profiles s WHERE s.school_id=NEW.school_id AND s.id=NEW.target_id AND s.status='active' AND s.joined_on<=NEW.posted_on)) THEN RAISE(ABORT,'constraint failed: invalid staff payroll obligation') END;
 SELECT CASE WHEN NEW.kind='supplier_bill' AND (NEW.account NOT IN('rent','utilities','supplies','maintenance','other-expense','equipment','other-assets') OR length(trim(NEW.reference))<1 OR NEW.period<NEW.posted_on OR NOT EXISTS(SELECT 1 FROM finance_suppliers s WHERE s.school_id=NEW.school_id AND s.id=NEW.target_id)) THEN RAISE(ABORT,'constraint failed: invalid supplier invoice') END;
 SELECT CASE WHEN NEW.kind IN('obligation_pay','obligation_credit','obligation_debit') AND NOT EXISTS(SELECT 1 FROM finance_obligation_balances o WHERE o.school_id=NEW.school_id AND o.id=NEW.target_id AND (NEW.kind='obligation_debit' OR NEW.amount<=o.balance) AND NEW.posted_on>=o.posted_on AND NEW.posted_on>=COALESCE((SELECT MAX(x.posted_on) FROM finance_operations x WHERE x.school_id=o.school_id AND x.target_id=o.id),'0000-00-00') AND (NEW.kind<>'obligation_pay' OR NEW.account IN('cash','bank'))) THEN RAISE(ABORT,'constraint failed: payable balance or chronology invalid') END;
 SELECT CASE WHEN NEW.kind='advance_receive' AND (NEW.account NOT IN('cash','bank') OR NOT EXISTS(SELECT 1 FROM students s WHERE s.school_id=NEW.school_id AND s.id=NEW.target_id AND s.status='active' AND s.admitted<=NEW.posted_on)) THEN RAISE(ABORT,'constraint failed: invalid advance receipt') END;
 SELECT CASE WHEN NEW.kind IN('advance_apply','advance_refund') AND NOT EXISTS(SELECT 1 FROM finance_advance_balances a WHERE a.school_id=NEW.school_id AND a.id=NEW.target_id AND NEW.amount<=a.balance AND NEW.posted_on>=a.posted_on AND NEW.posted_on>=COALESCE((SELECT MAX(x.posted_on) FROM finance_operations x WHERE x.school_id=a.school_id AND x.target_id=a.id),'0000-00-00') AND (NEW.kind<>'advance_refund' OR NEW.account IN('cash','bank'))) THEN RAISE(ABORT,'constraint failed: advance balance or chronology invalid') END;
 SELECT CASE WHEN NEW.kind='advance_apply' AND NOT EXISTS(SELECT 1 FROM finance_advance_balances a JOIN challans c ON c.school_id=a.school_id AND c.student_id=a.target_id WHERE a.school_id=NEW.school_id AND a.id=NEW.target_id AND c.id=NEW.related_id AND NEW.posted_on>=c.month||'-01' AND NEW.amount+MAX(COALESCE((SELECT SUM(e.amount) FROM finance_bill_events e WHERE e.school_id=c.school_id AND e.challan_id=c.id AND e.event_on<=NEW.posted_on),0),COALESCE((SELECT MAX(r.net) FROM finance_receipt_daily_running r WHERE r.school_id=c.school_id AND r.challan_id=c.id AND r.paid_on>=NEW.posted_on),COALESCE((SELECT SUM(e.amount) FROM finance_bill_events e WHERE e.school_id=c.school_id AND e.challan_id=c.id AND e.event_on<=NEW.posted_on),0)))<=c.gross-c.concession) THEN RAISE(ABORT,'constraint failed: advance application exceeds historical invoice balance or belongs to another student') END;
 SELECT CASE WHEN NEW.kind='fee_refund' AND NOT EXISTS(SELECT 1 FROM payments p WHERE p.school_id=NEW.school_id AND p.id=NEW.target_id AND NEW.account IN('cash','bank') AND NEW.posted_on>=p.paid_on AND NOT EXISTS(SELECT 1 FROM finance_payment_reversals r WHERE r.school_id=p.school_id AND r.payment_id=p.id) AND NEW.posted_on>=COALESCE((SELECT MAX(x.posted_on) FROM finance_operations x WHERE x.school_id=p.school_id AND x.target_id=p.id AND x.kind='fee_refund'),'0000-00-00') AND NEW.amount<=p.amount-COALESCE((SELECT SUM(x.amount) FROM finance_operations x WHERE x.school_id=p.school_id AND x.target_id=p.id AND x.kind='fee_refund'),0)) THEN RAISE(ABORT,'constraint failed: refund exceeds unrefunded receipt balance or has invalid date') END;
 END;

CREATE TRIGGER finance_operations_no_delete BEFORE DELETE ON finance_operations BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_operations_no_update BEFORE UPDATE ON finance_operations BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_payment_no_delete BEFORE DELETE ON payments BEGIN SELECT RAISE(ABORT,'constraint failed: payment is immutable'); END;

CREATE TRIGGER finance_payment_no_update BEFORE UPDATE ON payments BEGIN SELECT RAISE(ABORT,'constraint failed: payment is immutable'); END;

CREATE TRIGGER finance_receipt_after_bill_period BEFORE INSERT ON payments
 WHEN NOT EXISTS(SELECT 1 FROM payments WHERE id=NEW.id)
 AND NEW.paid_on < (SELECT month||'-01' FROM challans WHERE school_id=NEW.school_id AND id=NEW.challan_id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: receipt precedes billing period'); END;

CREATE TRIGGER finance_receipt_historical_cap BEFORE INSERT ON payments WHEN NOT EXISTS(SELECT 1 FROM payments WHERE id=NEW.id) AND EXISTS(SELECT 1 FROM challans c WHERE c.school_id=NEW.school_id AND c.id=NEW.challan_id
 AND NEW.amount+MAX(COALESCE((SELECT SUM(e.amount) FROM finance_bill_events e WHERE e.school_id=c.school_id AND e.challan_id=c.id AND e.event_on<=NEW.paid_on),0),
 COALESCE((SELECT MAX(r.net) FROM finance_receipt_daily_running r WHERE r.school_id=c.school_id AND r.challan_id=c.id AND r.paid_on>=NEW.paid_on),COALESCE((SELECT SUM(e.amount) FROM finance_bill_events e WHERE e.school_id=c.school_id AND e.challan_id=c.id AND e.event_on<=NEW.paid_on),0)))>c.gross-c.concession)
 BEGIN SELECT RAISE(ABORT,'constraint failed: payment exceeds historical balance'); END;

CREATE TRIGGER finance_receipt_reversal_date BEFORE INSERT ON finance_payment_reversals
 WHEN NEW.reversed_on < (SELECT paid_on FROM payments WHERE school_id=NEW.school_id AND id=NEW.payment_id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: reversal precedes receipt'); END;

CREATE TRIGGER finance_receipt_reversal_no_delete BEFORE DELETE ON finance_payment_reversals BEGIN SELECT RAISE(ABORT,'constraint failed: reversal is immutable'); END;

CREATE TRIGGER finance_receipt_reversal_no_update BEFORE UPDATE ON finance_payment_reversals BEGIN SELECT RAISE(ABORT,'constraint failed: reversal is immutable'); END;

CREATE TRIGGER finance_receipt_reverse_after_refund BEFORE INSERT ON finance_payment_reversals WHEN EXISTS(SELECT 1 FROM finance_operations o WHERE o.school_id=NEW.school_id AND o.target_id=NEW.payment_id AND o.kind='fee_refund') BEGIN SELECT RAISE(ABORT,'constraint failed: receipt already partially refunded; refund only the remaining balance'); END;

CREATE TRIGGER finance_request_authorize BEFORE INSERT ON finance_approval_requests
 WHEN NOT EXISTS(SELECT 1 FROM users WHERE school_id=NEW.school_id AND id=NEW.created_by AND active=1 AND role IN('accountant','admin'))
 BEGIN SELECT RAISE(ABORT,'constraint failed: finance request authority changed'); END;

CREATE TRIGGER finance_supplier_authorize BEFORE INSERT ON finance_suppliers WHEN NOT EXISTS(SELECT 1 FROM users WHERE school_id=NEW.school_id AND id=NEW.created_by AND active=1 AND role IN('admin','accountant')) BEGIN SELECT RAISE(ABORT,'constraint failed: supplier access changed'); END;

CREATE TRIGGER finance_suppliers_no_delete BEFORE DELETE ON finance_suppliers BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_suppliers_no_update BEFORE UPDATE ON finance_suppliers BEGIN SELECT RAISE(ABORT,'constraint failed: immutable finance record'); END;

CREATE TRIGGER finance_voucher_no_delete BEFORE DELETE ON finance_vouchers BEGIN SELECT RAISE(ABORT,'constraint failed: voucher is immutable'); END;

CREATE TRIGGER finance_voucher_no_update BEFORE UPDATE ON finance_vouchers BEGIN SELECT RAISE(ABORT,'constraint failed: voucher is immutable'); END;

CREATE TRIGGER finance_voucher_reversal_date BEFORE INSERT ON finance_voucher_reversals
 WHEN NEW.reversed_on < (SELECT posted_on FROM finance_vouchers WHERE school_id=NEW.school_id AND id=NEW.voucher_id)
 BEGIN SELECT RAISE(ABORT,'constraint failed: reversal precedes voucher'); END;

CREATE TRIGGER finance_voucher_reversal_no_delete BEFORE DELETE ON finance_voucher_reversals BEGIN SELECT RAISE(ABORT,'constraint failed: reversal is immutable'); END;

CREATE TRIGGER finance_voucher_reversal_no_update BEFORE UPDATE ON finance_voucher_reversals BEGIN SELECT RAISE(ABORT,'constraint failed: reversal is immutable'); END;

CREATE TRIGGER hr_account_reenable_guard BEFORE UPDATE OF active ON users WHEN NEW.active=1 AND EXISTS(SELECT 1 FROM staff_profiles p WHERE p.school_id=NEW.school_id AND p.user_id=NEW.id AND p.status='inactive')
 BEGIN SELECT RAISE(ABORT,'constraint failed: restore linked employment before enabling account'); END;

CREATE TRIGGER hr_attendance_events_no_delete BEFORE DELETE ON hr_attendance_events BEGIN SELECT RAISE(ABORT,'constraint failed: immutable HR record'); END;

CREATE TRIGGER hr_attendance_events_no_update BEFORE UPDATE ON hr_attendance_events BEGIN SELECT RAISE(ABORT,'constraint failed: immutable HR record'); END;

CREATE TRIGGER hr_attendance_guard BEFORE INSERT ON hr_attendance_events BEGIN
 SELECT CASE WHEN NEW.day>date('now','+5 hours') OR NOT EXISTS(SELECT 1 FROM users u JOIN hr_employment_history h ON h.school_id=u.school_id
 WHERE u.school_id=NEW.school_id AND u.id=NEW.actor_id AND u.active=1 AND u.role='admin' AND h.staff_id=NEW.staff_id AND h.seq=(SELECT h2.seq FROM hr_employment_history h2 WHERE h2.school_id=NEW.school_id AND h2.staff_id=NEW.staff_id AND h2.effective_on<=NEW.day ORDER BY h2.effective_on DESC,h2.seq DESC LIMIT 1) AND h.status='active' AND h.joined_on<=NEW.day)
 THEN RAISE(ABORT,'constraint failed: staff attendance is outside tracked active employment or unauthorized') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM hr_leave_status r WHERE r.school_id=NEW.school_id AND r.staff_id=NEW.staff_id AND r.status='approved' AND NEW.day BETWEEN r.start_on AND r.end_on)
 THEN RAISE(ABORT,'constraint failed: attendance conflicts with approved leave') END;
 SELECT CASE WHEN NEW.prior_id IS NOT (SELECT e.id FROM hr_attendance_current e WHERE e.school_id=NEW.school_id AND e.staff_id=NEW.staff_id AND e.day=NEW.day) OR
 EXISTS(SELECT 1 FROM hr_attendance_events e WHERE e.school_id=NEW.school_id AND e.id=NEW.prior_id AND e.status=NEW.status)
 THEN RAISE(ABORT,'constraint failed: attendance changed or correction has no change') END;
 END;

CREATE TRIGGER hr_department_archive_guard BEFORE UPDATE ON hr_departments WHEN
 NEW.school_id<>OLD.school_id OR NEW.name<>OLD.name COLLATE BINARY OR NEW.created_at<>OLD.created_at OR
 (NEW.active=0 AND EXISTS(SELECT 1 FROM staff_profiles p WHERE p.school_id=OLD.school_id AND p.department=OLD.name COLLATE NOCASE AND p.status='active'))
 BEGIN SELECT RAISE(ABORT,'constraint failed: department has active staff or identity cannot change'); END;

CREATE TRIGGER hr_department_no_delete BEFORE DELETE ON hr_departments BEGIN SELECT RAISE(ABORT,'constraint failed: immutable department identity'); END;

CREATE TRIGGER hr_employment_history_no_delete BEFORE DELETE ON hr_employment_history BEGIN SELECT RAISE(ABORT,'constraint failed: immutable HR record'); END;

CREATE TRIGGER hr_employment_history_no_update BEFORE UPDATE ON hr_employment_history BEGIN SELECT RAISE(ABORT,'constraint failed: immutable HR record'); END;

CREATE TRIGGER hr_leave_cancel_guard BEFORE INSERT ON hr_leave_cancellations BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM hr_leave_status r JOIN users u ON u.school_id=r.school_id AND u.id=NEW.actor_id JOIN staff_profiles p ON p.school_id=r.school_id AND p.id=r.staff_id
 WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id AND u.active=1 AND
 (u.role='admin' OR (u.role IN('teacher','accountant') AND p.user_id=u.id)) AND
 (r.status='pending' OR (r.status='approved' AND r.start_on>date('now','+5 hours'))))
 THEN RAISE(ABORT,'constraint failed: leave cannot be cancelled in its present state') END;
 END;

CREATE TRIGGER hr_leave_cancellations_no_delete BEFORE DELETE ON hr_leave_cancellations BEGIN SELECT RAISE(ABORT,'constraint failed: immutable HR record'); END;

CREATE TRIGGER hr_leave_cancellations_no_update BEFORE UPDATE ON hr_leave_cancellations BEGIN SELECT RAISE(ABORT,'constraint failed: immutable HR record'); END;

CREATE TRIGGER hr_leave_decision_guard BEFORE INSERT ON hr_leave_decisions BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM hr_leave_status r JOIN users u ON u.school_id=r.school_id AND u.id=NEW.actor_id JOIN staff_profiles p ON p.school_id=r.school_id AND p.id=r.staff_id
 WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id AND r.status='pending' AND r.created_by<>u.id AND u.active=1 AND u.role='admin' AND
 (NEW.decision='rejected' OR (p.status='active' AND r.start_on>=date('now','+5 hours') AND NOT EXISTS(SELECT 1 FROM hr_attendance_current e WHERE e.school_id=r.school_id AND e.staff_id=r.staff_id AND e.day BETWEEN r.start_on AND r.end_on))))
 THEN RAISE(ABORT,'constraint failed: independent leave review or eligible dates required') END;
 END;

CREATE TRIGGER hr_leave_decisions_no_delete BEFORE DELETE ON hr_leave_decisions BEGIN SELECT RAISE(ABORT,'constraint failed: immutable HR record'); END;

CREATE TRIGGER hr_leave_decisions_no_update BEFORE UPDATE ON hr_leave_decisions BEGIN SELECT RAISE(ABORT,'constraint failed: immutable HR record'); END;

CREATE TRIGGER hr_leave_request_guard BEFORE INSERT ON hr_leave_requests BEGIN
 SELECT CASE WHEN NEW.start_on<date('now','+5 hours') OR NEW.end_on>date('now','+5 hours','+365 days') OR NOT EXISTS(SELECT 1 FROM staff_profiles p JOIN users u ON u.school_id=p.school_id AND u.id=NEW.created_by WHERE p.school_id=NEW.school_id AND p.id=NEW.staff_id AND p.status='active' AND p.joined_on<=NEW.start_on AND u.active=1 AND (u.role='admin' OR (u.role IN('teacher','accountant') AND p.user_id=u.id)))
 THEN RAISE(ABORT,'constraint failed: leave request is not authorized or dates are invalid') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM hr_leave_status r WHERE r.school_id=NEW.school_id AND r.staff_id=NEW.staff_id AND r.status IN('pending','approved') AND r.start_on<=NEW.end_on AND r.end_on>=NEW.start_on) OR EXISTS(SELECT 1 FROM hr_attendance_current e WHERE e.school_id=NEW.school_id AND e.staff_id=NEW.staff_id AND e.day BETWEEN NEW.start_on AND NEW.end_on)
 THEN RAISE(ABORT,'constraint failed: leave overlaps existing leave or attendance') END;
 END;

CREATE TRIGGER hr_leave_requests_no_delete BEFORE DELETE ON hr_leave_requests BEGIN SELECT RAISE(ABORT,'constraint failed: immutable HR record'); END;

CREATE TRIGGER hr_leave_requests_no_update BEFORE UPDATE ON hr_leave_requests BEGIN SELECT RAISE(ABORT,'constraint failed: immutable HR record'); END;

CREATE TRIGGER hr_staff_after_insert AFTER INSERT ON staff_profiles BEGIN
 INSERT OR IGNORE INTO hr_departments VALUES(NEW.school_id,NEW.department,1,NEW.updated_at);
 INSERT INTO hr_employment_history(school_id,staff_id,kind,effective_on,recorded_at,staff_no,name,designation,department,joined_on,status,user_id)
 VALUES(NEW.school_id,NEW.id,'created',date('now','+5 hours'),NEW.updated_at,NEW.staff_no,NEW.name,NEW.designation,NEW.department,NEW.joined_on,NEW.status,NEW.user_id);
 END;

CREATE TRIGGER hr_staff_after_update AFTER UPDATE ON staff_profiles WHEN NEW.staff_no<>OLD.staff_no OR NEW.name<>OLD.name OR NEW.designation<>OLD.designation OR NEW.department<>OLD.department OR NEW.joined_on<>OLD.joined_on OR NEW.status<>OLD.status OR NEW.user_id IS NOT OLD.user_id BEGIN
 INSERT OR IGNORE INTO hr_departments VALUES(NEW.school_id,NEW.department,1,NEW.updated_at);
 INSERT INTO hr_employment_history(school_id,staff_id,kind,effective_on,recorded_at,staff_no,name,designation,department,joined_on,status,user_id)
 VALUES(NEW.school_id,NEW.id,CASE WHEN NEW.status<>OLD.status THEN CASE WHEN NEW.status='active' THEN 'restored' ELSE 'archived' END ELSE 'changed' END,date('now','+5 hours'),NEW.updated_at,NEW.staff_no,NEW.name,NEW.designation,NEW.department,NEW.joined_on,NEW.status,NEW.user_id);
 END;

CREATE TRIGGER hr_staff_insert_guard BEFORE INSERT ON staff_profiles WHEN
 length(trim(NEW.department)) NOT BETWEEN 1 AND 80 OR length(trim(NEW.staff_no)) NOT BETWEEN 1 AND 40 OR
 NEW.joined_on>date('now','+5 hours') OR date(NEW.joined_on,'+0 days') IS NULL OR date(NEW.joined_on,'+0 days')<>NEW.joined_on OR
 (NEW.status='inactive' AND NEW.user_id IS NOT NULL AND EXISTS(SELECT 1 FROM users u WHERE u.school_id=NEW.school_id AND u.id=NEW.user_id AND u.active=1)) OR
 EXISTS(SELECT 1 FROM hr_departments d WHERE d.school_id=NEW.school_id AND d.name=NEW.department COLLATE NOCASE AND d.active=0) OR
 (NEW.user_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM users u WHERE u.school_id=NEW.school_id AND u.id=NEW.user_id AND u.role IN('teacher','accountant')))
 BEGIN SELECT RAISE(ABORT,'constraint failed: invalid staff details or inactive department'); END;

CREATE TRIGGER hr_staff_no_delete BEFORE DELETE ON staff_profiles BEGIN SELECT RAISE(ABORT,'constraint failed: employment records must be archived'); END;

CREATE TRIGGER hr_staff_update_guard BEFORE UPDATE ON staff_profiles BEGIN
 SELECT CASE WHEN NEW.id<>OLD.id OR NEW.school_id<>OLD.school_id THEN RAISE(ABORT,'constraint failed: immutable staff identity') END;
 SELECT CASE WHEN length(trim(NEW.department)) NOT BETWEEN 1 AND 80 OR length(trim(NEW.staff_no)) NOT BETWEEN 1 AND 40 OR NEW.joined_on>date('now','+5 hours') OR date(NEW.joined_on,'+0 days') IS NULL OR date(NEW.joined_on,'+0 days')<>NEW.joined_on OR
 (NEW.status='active' AND EXISTS(SELECT 1 FROM hr_departments d WHERE d.school_id=NEW.school_id AND d.name=NEW.department COLLATE NOCASE AND d.active=0)) OR
 (NEW.user_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM users u WHERE u.school_id=NEW.school_id AND u.id=NEW.user_id AND u.role IN('teacher','accountant'))) THEN RAISE(ABORT,'constraint failed: invalid staff details or inactive department') END;
 SELECT CASE WHEN (NEW.joined_on<>OLD.joined_on OR NEW.user_id IS NOT OLD.user_id OR NEW.staff_no<>OLD.staff_no) AND
 (EXISTS(SELECT 1 FROM hr_attendance_events e WHERE e.school_id=OLD.school_id AND e.staff_id=OLD.id) OR EXISTS(SELECT 1 FROM hr_leave_requests r WHERE r.school_id=OLD.school_id AND r.staff_id=OLD.id) OR EXISTS(SELECT 1 FROM finance_operations f WHERE f.school_id=OLD.school_id AND f.target_id=OLD.id AND f.kind='salary_accrue'))
 THEN RAISE(ABORT,'constraint failed: staff identity has historical HR or payroll records') END;
 SELECT CASE WHEN NEW.status='inactive' AND NEW.user_id IS NOT NULL AND EXISTS(SELECT 1 FROM users u WHERE u.school_id=NEW.school_id AND u.id=NEW.user_id AND u.active=1) THEN RAISE(ABORT,'constraint failed: disable linked account before archiving employment') END;
 SELECT CASE WHEN OLD.status='active' AND NEW.status='inactive' AND
 (EXISTS(SELECT 1 FROM hr_attendance_current e WHERE e.school_id=OLD.school_id AND e.staff_id=OLD.id AND e.day>=date('now','+5 hours')) OR EXISTS(SELECT 1 FROM hr_leave_status r WHERE r.school_id=OLD.school_id AND r.staff_id=OLD.id AND r.status IN('pending','approved') AND r.end_on>=date('now','+5 hours')))
 THEN RAISE(ABORT,'constraint failed: staff has current attendance or unresolved leave') END;
 END;

CREATE TRIGGER institution_decision_guard BEFORE INSERT ON institution_config_decisions
 WHEN NOT EXISTS(SELECT 1 FROM institution_config_status v JOIN users reviewer ON reviewer.school_id=v.school_id AND reviewer.id=NEW.actor_id
 JOIN users maker ON maker.school_id=v.school_id AND maker.id=v.created_by JOIN schools s ON s.id=v.school_id
 WHERE v.school_id=NEW.school_id AND v.id=NEW.version_id AND v.status='pending'
 AND reviewer.active=1 AND reviewer.role='admin'
 AND ((NEW.decision='withdrawn' AND v.created_by=NEW.actor_id)
 OR (NEW.decision='rejected' AND v.created_by<>NEW.actor_id)
 OR (NEW.decision='approved' AND v.created_by<>NEW.actor_id AND maker.active=1 AND maker.role='admin' AND v.school_session=s.session)))
 BEGIN SELECT RAISE(ABORT,'constraint failed: independent institutional review or current session required'); END;

CREATE TRIGGER institution_decisions_immutable_delete BEFORE DELETE ON institution_config_decisions
 BEGIN SELECT RAISE(ABORT,'institution configuration history is immutable'); END;

CREATE TRIGGER institution_decisions_immutable_update BEFORE UPDATE ON institution_config_decisions
 BEGIN SELECT RAISE(ABORT,'institution configuration history is immutable'); END;

CREATE TRIGGER institution_version_guard BEFORE INSERT ON institution_config_versions
 WHEN NOT EXISTS(SELECT 1 FROM users u JOIN schools s ON s.id=u.school_id WHERE u.school_id=NEW.school_id AND u.id=NEW.created_by AND u.role='admin' AND u.active=1 AND s.session=NEW.school_session)
 OR NEW.base_revision<>COALESCE((SELECT MAX(v.revision) FROM institution_config_versions v WHERE v.school_id=NEW.school_id),0)
 OR EXISTS(SELECT 1 FROM institution_config_status v WHERE v.school_id=NEW.school_id AND v.status='pending')
 BEGIN SELECT RAISE(ABORT,'constraint failed: institution configuration is stale or awaiting review'); END;

CREATE TRIGGER institution_versions_immutable_delete BEFORE DELETE ON institution_config_versions
 BEGIN SELECT RAISE(ABORT,'institution configuration history is immutable'); END;

CREATE TRIGGER institution_versions_immutable_update BEFORE UPDATE ON institution_config_versions
 BEGIN SELECT RAISE(ABORT,'institution configuration history is immutable'); END;

CREATE TRIGGER inv_decision_guard BEFORE INSERT ON inv_decisions BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM inv_request_status r JOIN users u ON u.school_id=r.school_id AND u.id=NEW.actor_id WHERE r.school_id=NEW.school_id AND r.id=NEW.request_id AND r.status='pending' AND u.active=1 AND ((NEW.decision='approved' AND u.role='admin' AND u.id<>r.created_by) OR (NEW.decision='rejected' AND u.role='admin') OR (NEW.decision='withdrawn' AND u.id=r.created_by))) THEN RAISE(ABORT,'constraint failed: inventory decision requires independent administrator approval') END;
 SELECT CASE WHEN NEW.decision='approved' AND NOT EXISTS(SELECT 1 FROM inv_valid_requests v WHERE v.school_id=NEW.school_id AND v.id=NEW.request_id) THEN RAISE(ABORT,'constraint failed: inventory request is stale, invalid or exceeds available quantity or invoice allocation') END;
 END;

CREATE TRIGGER inv_decisions_no_delete BEFORE DELETE ON inv_decisions BEGIN SELECT RAISE(ABORT,'constraint failed: immutable inventory decision'); END;

CREATE TRIGGER inv_decisions_no_update BEFORE UPDATE ON inv_decisions BEGIN SELECT RAISE(ABORT,'constraint failed: immutable inventory decision'); END;

CREATE TRIGGER inv_request_guard AFTER INSERT ON inv_requests BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM inv_valid_requests v WHERE v.school_id=NEW.school_id AND v.id=NEW.id) THEN RAISE(ABORT,'constraint failed: inventory request is stale, invalid or exceeds available quantity or invoice allocation') END;
 SELECT CASE WHEN NEW.kind IN('asset_register','stock_register') AND EXISTS(SELECT 1 FROM inv_request_status x WHERE x.school_id=NEW.school_id AND x.id<>NEW.id AND x.kind=NEW.kind AND x.code=NEW.code COLLATE NOCASE AND x.status='pending') THEN RAISE(ABORT,'constraint failed: inventory code already pending') END;
 END;

CREATE TRIGGER inv_requests_no_delete BEFORE DELETE ON inv_requests BEGIN SELECT RAISE(ABORT,'constraint failed: immutable inventory record'); END;

CREATE TRIGGER inv_requests_no_update BEFORE UPDATE ON inv_requests BEGIN SELECT RAISE(ABORT,'constraint failed: immutable inventory record'); END;

CREATE TRIGGER marks_published_no_delete BEFORE DELETE ON marks
 WHEN EXISTS(SELECT 1 FROM exam_subjects es JOIN exams e ON e.school_id=es.school_id AND e.id=es.exam_id WHERE es.school_id=OLD.school_id AND es.id=OLD.subject_id AND e.published=1)
 BEGIN SELECT RAISE(ABORT,'constraint failed: published marks are immutable'); END;

CREATE TRIGGER marks_valid_insert BEFORE INSERT ON marks WHEN NOT EXISTS(
 SELECT 1 FROM exam_subjects es JOIN exams e ON e.school_id=es.school_id AND e.id=es.exam_id
 JOIN students st ON st.school_id=es.school_id AND st.id=NEW.student_id
 LEFT JOIN student_lifecycle_events ev ON ev.id=(SELECT l.id FROM student_lifecycle_events l WHERE l.school_id=st.school_id AND l.student_id=st.id AND l.effective_on>e.date ORDER BY l.effective_on LIMIT 1)
 WHERE es.school_id=NEW.school_id AND es.id=NEW.subject_id AND e.published=0
 AND typeof(NEW.obtained)='integer' AND NEW.obtained BETWEEN 0 AND es.total
 AND st.admitted<=e.date AND COALESCE(ev.from_class_id,st.class_id)=e.class_id AND COALESCE(ev.from_status,st.status)='active')
 BEGIN SELECT RAISE(ABORT,'constraint failed: invalid mark or published assessment'); END;

CREATE TRIGGER marks_valid_update BEFORE UPDATE ON marks
 WHEN NEW.school_id<>OLD.school_id OR NEW.subject_id<>OLD.subject_id OR NEW.student_id<>OLD.student_id OR NOT EXISTS(
 SELECT 1 FROM exam_subjects es JOIN exams e ON e.school_id=es.school_id AND e.id=es.exam_id
 JOIN students st ON st.school_id=es.school_id AND st.id=NEW.student_id
 LEFT JOIN student_lifecycle_events ev ON ev.id=(SELECT l.id FROM student_lifecycle_events l WHERE l.school_id=st.school_id AND l.student_id=st.id AND l.effective_on>e.date ORDER BY l.effective_on LIMIT 1)
 WHERE es.school_id=NEW.school_id AND es.id=NEW.subject_id AND e.published=0
 AND typeof(NEW.obtained)='integer' AND NEW.obtained BETWEEN 0 AND es.total
 AND st.admitted<=e.date AND COALESCE(ev.from_class_id,st.class_id)=e.class_id AND COALESCE(ev.from_status,st.status)='active')
 BEGIN SELECT RAISE(ABORT,'constraint failed: invalid mark or published assessment'); END;

CREATE TRIGGER session_activity_on_insert AFTER INSERT ON sessions
 BEGIN INSERT INTO session_activity(token_hash,last_seen_at) VALUES(NEW.token_hash,CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)); END;

CREATE TRIGGER session_idle_check_discard AFTER INSERT ON session_idle_checks
 BEGIN DELETE FROM session_idle_checks WHERE rowid=NEW.rowid; END;

CREATE TRIGGER session_idle_check_expiry BEFORE INSERT ON session_idle_checks
 WHEN NOT EXISTS(SELECT 1 FROM session_activity a WHERE a.token_hash=NEW.token_hash AND a.last_seen_at>CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)-1800000)
 BEGIN SELECT RAISE(ABORT,'constraint failed: write session or authorization changed'); END;
