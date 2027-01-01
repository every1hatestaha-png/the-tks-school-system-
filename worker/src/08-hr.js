// Shared HR service. Every query is scoped to the authenticated school and self-service to the linked staff record.
export async function hrApi({db,u,path,method,params,readBody,fail,uuid,now}){
 if(!path.startsWith('/api/hr/')&&path!=='/api/hr')return null;
 if(!['admin','teacher','accountant'].includes(u.role))fail(403,'Human resources access is not available.');
 const school=u.school_id,admin=u.role==='admin',today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Karachi'});
 const ok=(data,status=200)=>({status,data}),op=(sql,...args)=>({sql,args}),requireAdmin=()=>{if(!admin)fail(403,'Only school administration can perform this HR action.')};
 const str=(v,label,min=1,max=300)=>{if(typeof v!=='string'||v.trim().length<min||v.length>max)fail(400,label+' must be '+min+'–'+max+' characters.');return v.trim()};
 const validDate=(v,label)=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||isNaN(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)fail(400,label+' must be a valid date.');return v};
 const validMonth=v=>{if(typeof v!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(v)||v>today.slice(0,7))fail(400,'Choose a valid non-future reporting month.');return v};
 const key=v=>{if(typeof v!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v))fail(400,'A unique request ID is required.');return v.toLowerCase()};
 const offset=v=>{if(v===null)return 0;if(!/^\d{1,6}$/.test(v)||Number(v)>100000)fail(400,'Invalid page offset.');return Number(v)};
 const audit=(event,id)=>op('INSERT INTO audit VALUES(?,?,?,?,?,?)',uuid(),school,u.id,event,id,now());
 const scope=admin?{sql:'',args:[]}:{sql:' AND p.user_id=?',args:[u.id]};
 const getStaff=async id=>{const s=await db.one('SELECT p.* FROM staff_profiles p WHERE p.school_id=? AND p.id=?'+scope.sql,[school,id,...scope.args]);if(!s)fail(404,'Staff record not found or not linked to your account.');return s};
 const getLeave=async id=>{const r=await db.one('SELECT r.* FROM hr_leave_status r JOIN staff_profiles p ON p.school_id=r.school_id AND p.id=r.staff_id WHERE r.school_id=? AND r.id=?'+scope.sql,[school,id,...scope.args]);if(!r)fail(404,'Leave request not found.');return r};
 const eligible=async(id,d)=>db.one("SELECT * FROM hr_employment_history WHERE school_id=? AND staff_id=? AND effective_on<=? ORDER BY effective_on DESC,seq DESC LIMIT 1",[school,id,d]);
 const departmentListing=()=>db.all("SELECT d.name,d.active,COUNT(p.id) AS staff_count,COALESCE(SUM(p.status='active'),0) AS active_count FROM hr_departments d LEFT JOIN staff_profiles p ON p.school_id=d.school_id AND p.department=d.name COLLATE NOCASE WHERE d.school_id=? GROUP BY d.school_id,d.name ORDER BY d.active DESC,d.name LIMIT 501",[school]);
 if(path==='/api/hr/departments'&&method==='GET'){requireAdmin();const rows=await departmentListing();return ok({departments:rows.slice(0,500),truncated:rows.length>500});}
 if(path==='/api/hr'&&method==='GET'){
  const day=validDate(params.get('date')||today,'Attendance date'),month=validMonth(params.get('month')||today.slice(0,7)),page=offset(params.get('offset')),leave_page=offset(params.get('leave_offset'));
  if(day>today)fail(400,'Attendance cannot be recorded for a future day.');
  const start=month+'-01',end=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).toISOString().slice(0,10),reportEnd=end<today?end:today;
  // Roster shows latest known employment state on the chosen day rather than projecting today's status backward.
  const rosterSql="SELECT p.id,p.staff_no,p.name,p.designation,p.department,p.joined_on,p.status,p.user_id,h.status AS employment_status,h.department AS day_department,e.id AS attendance_id,CASE WHEN h.status='active' AND h.joined_on<=? THEN COALESCE(e.status,CASE WHEN EXISTS(SELECT 1 FROM hr_leave_status r WHERE r.school_id=p.school_id AND r.staff_id=p.id AND r.status='approved' AND ? BETWEEN r.start_on AND r.end_on) THEN 'Leave' ELSE 'Unmarked' END) ELSE 'Not eligible' END AS attendance_status, h.effective_on AS employment_effective_on FROM staff_profiles p LEFT JOIN hr_employment_history h ON h.seq=(SELECT x.seq FROM hr_employment_history x WHERE x.school_id=p.school_id AND x.staff_id=p.id AND x.effective_on<=? ORDER BY x.effective_on DESC,x.seq DESC LIMIT 1) LEFT JOIN hr_attendance_current e ON e.school_id=p.school_id AND e.staff_id=p.id AND e.day=? WHERE p.school_id=?"+scope.sql;
  const rosterArgs=[day,day,day,day,school,...scope.args];
  const counts=await db.one("SELECT COUNT(*) AS total,COALESCE(SUM(status='active'),0) AS active,COALESCE(SUM(attendance_status='Present'),0) AS present,COALESCE(SUM(attendance_status='Late'),0) AS late,COALESCE(SUM(attendance_status='Absent'),0) AS absent,COALESCE(SUM(attendance_status='Leave'),0) AS on_leave,COALESCE(SUM(attendance_status='Unmarked'),0) AS unmarked FROM ("+rosterSql+")",rosterArgs);
  const staff=await db.all("SELECT x.*,COALESCE((SELECT COUNT(*) FROM hr_attendance_current a WHERE a.school_id=? AND a.staff_id=x.id AND a.day BETWEEN ? AND ? AND a.status='Present'),0) present_days,COALESCE((SELECT COUNT(*) FROM hr_attendance_current a WHERE a.school_id=? AND a.staff_id=x.id AND a.day BETWEEN ? AND ? AND a.status='Late'),0) late_days,COALESCE((SELECT COUNT(*) FROM hr_attendance_current a WHERE a.school_id=? AND a.staff_id=x.id AND a.day BETWEEN ? AND ? AND a.status='Absent'),0) absent_days,COALESCE((SELECT SUM(julianday(MIN(r.end_on,?))-julianday(MAX(r.start_on,?))+1) FROM hr_leave_status r WHERE r.school_id=? AND r.staff_id=x.id AND r.status='approved' AND r.start_on<=? AND r.end_on>=?),0) leave_days FROM ("+rosterSql+") x ORDER BY x.status,x.name,x.id LIMIT 100 OFFSET ?",[school,start,reportEnd,school,start,reportEnd,school,start,reportEnd,reportEnd,start,school,reportEnd,start,...rosterArgs,page]);
  // Financial amounts are deliberately available only to admin in HR, never to a teacher or to an accountant's personal HR view.
  const salaries=admin?await db.all("SELECT o.target_id,o.amount+COALESCE(SUM(CASE WHEN x.kind='obligation_debit' THEN x.amount WHEN x.kind='obligation_credit' THEN -x.amount ELSE 0 END),0) AS amount,COALESCE(SUM(CASE WHEN x.kind='obligation_pay' THEN x.amount ELSE 0 END),0) AS paid,o.amount+COALESCE(SUM(CASE WHEN x.kind='obligation_debit' THEN x.amount ELSE -x.amount END),0) AS balance,o.id AS obligation_id FROM finance_operations o LEFT JOIN finance_operations x ON x.school_id=o.school_id AND x.target_id=o.id AND x.kind IN('obligation_pay','obligation_debit','obligation_credit') AND x.posted_on<=? WHERE o.school_id=? AND o.kind='salary_accrue' AND o.period=? AND o.posted_on<=? AND o.target_id IN (SELECT id FROM staff_profiles WHERE school_id=? ORDER BY status,name,id LIMIT 100 OFFSET ?) GROUP BY o.id",[reportEnd,school,month,reportEnd,school,page]):[];
  if(admin)for(const p of staff)p.payroll=salaries.find(x=>x.target_id===p.id)||null;
  const leaveWhere=' FROM hr_leave_status r JOIN staff_profiles p ON p.school_id=r.school_id AND p.id=r.staff_id WHERE r.school_id=?'+scope.sql;
  const leaveCounts=await db.one("SELECT COUNT(*) total,COALESCE(SUM(r.status='pending'),0) pending"+leaveWhere,[school,...scope.args]);
  const leaves=await db.all("SELECT r.*,p.name AS staff_name,p.staff_no"+leaveWhere+" ORDER BY r.status<>'pending',r.start_on DESC,r.created_at DESC,r.id LIMIT 100 OFFSET ?",[school,...scope.args,leave_page]);
  const departments=admin?await departmentListing():[];
  return ok({date:day,month,report_end:reportEnd,staff,counts,offset:page,leave_offset:leave_page,page_size:100,leaves,leave_counts:leaveCounts,departments:departments.slice(0,500),departments_truncated:departments.length>500});
 }
 if(path==='/api/hr/departments'&&method==='POST'){
  requireAdmin();const b=await readBody(),name=str(b.name,'Department name',1,80),old=await db.one('SELECT * FROM hr_departments WHERE school_id=? AND name=? COLLATE NOCASE',[school,name]);
  if(old)fail(409,'This department already exists. Restore it if archived.');
  await db.batch([op('INSERT INTO hr_departments VALUES(?,?,1,?)',school,name,now()),audit('hr.department_created',name)]);return ok({name},201);
 }
 if(path==='/api/hr/departments/status'&&method==='POST'){
  requireAdmin();const b=await readBody(),name=str(b.name,'Department name',1,80);
  if(typeof b.active!=='boolean')fail(400,'Choose department status.');
  const d=await db.one('SELECT * FROM hr_departments WHERE school_id=? AND name=? COLLATE NOCASE',[school,name]);
  if(!d)fail(404,'Department not found.');if(d.active===Number(b.active))return ok({name:d.name,replayed:true});
  if(!b.active&&await db.one("SELECT 1 FROM staff_profiles WHERE school_id=? AND department=? COLLATE NOCASE AND status='active'",[school,name]))fail(409,'Move active staff before archiving this department.');
  await db.batch([op('UPDATE hr_departments SET active=? WHERE school_id=? AND name=? COLLATE NOCASE',Number(b.active),school,d.name),audit(b.active?'hr.department_restored':'hr.department_archived',d.name)]);return ok({name:d.name});
 }
 const history=path.match(/^\/api\/hr\/staff\/([^/]+)\/history$/);
 if(history&&method==='GET'){
  const p=await getStaff(history[1]),m=validMonth(params.get('month')||today.slice(0,7));
  // Never expose staff login assignments or other employee IDs in self-service.
  const events=await db.all("SELECT h.seq,h.kind,h.effective_on,h.recorded_at,h.staff_no,h.name,h.designation,h.department,h.joined_on,h.status"+(admin?",(SELECT u.name FROM audit a JOIN users u ON u.school_id=a.school_id AND u.id=a.actor_id WHERE a.school_id=h.school_id AND a.entity_id=h.staff_id AND a.created_at=h.recorded_at AND a.event LIKE 'staff.%' LIMIT 1) AS actor":"")+" FROM hr_employment_history h WHERE h.school_id=? AND h.staff_id=? ORDER BY h.seq DESC LIMIT 201",[school,p.id]);
  const attendance=await db.all("SELECT e.id,e.day,e.status,e.prior_id,e.created_at"+(admin?",e.reason,u.name AS actor":"")+" FROM hr_attendance_events e JOIN users u ON u.school_id=e.school_id AND u.id=e.actor_id WHERE e.school_id=? AND e.staff_id=? AND substr(e.day,1,7)=? ORDER BY e.day DESC,e.created_at DESC,e.id LIMIT 201",[school,p.id,m]);
  return ok({staff:{id:p.id,name:p.name,staff_no:p.staff_no,designation:p.designation,department:p.department,joined_on:p.joined_on,status:p.status},employment:events.slice(0,200),attendance:attendance.slice(0,200),truncated:events.length>200||attendance.length>200});
 }
 if(path==='/api/hr/attendance'&&method==='POST'){
  requireAdmin();const b=await readBody(),staffId=str(b.staff_id,'Staff record',1,160),p=await getStaff(staffId),day=validDate(b.day,'Attendance date'),requestKey=key(b.request_id),reason=str(b.reason,'Attendance reason',3),prior=b.prior_id==null||b.prior_id===''?null:str(b.prior_id,'Previous record',1,160),status=b.status;
  if(!['Present','Late','Absent'].includes(status))fail(400,'Choose Present, Late or Absent. Approved leave is recorded through leave management.');
  const old=await db.one('SELECT * FROM hr_attendance_events WHERE school_id=? AND request_key=?',[school,requestKey]);
  if(old){if(old.staff_id===p.id&&old.day===day&&old.status===status&&old.reason===reason&&old.prior_id===prior&&old.actor_id===u.id)return ok({id:old.id,replayed:true});fail(409,'Request identifier was already used for different details.');}
  if(day>today)fail(400,'Attendance cannot be recorded for a future day.');
  const h=await eligible(p.id,day);if(!h||h.status!=='active'||h.joined_on>day)fail(409,'This date is outside tracked active employment.');
  if(await db.one("SELECT 1 FROM hr_leave_status WHERE school_id=? AND staff_id=? AND status='approved' AND ? BETWEEN start_on AND end_on",[school,p.id,day]))fail(409,'This date is covered by approved leave.');
  const current=await db.one('SELECT id,status FROM hr_attendance_current WHERE school_id=? AND staff_id=? AND day=?',[school,p.id,day]);
  if((current?.id||null)!==prior)fail(409,'Attendance changed since it was loaded. Refresh and retry.');
  if(current?.status===status)fail(409,'Choose a different status for a correction.');
  const id=uuid();await db.batch([op('INSERT INTO hr_attendance_events VALUES(?,?,?,?,?,?,?,?,?,?)',id,school,p.id,day,status,prior,requestKey,reason,u.id,now()),audit(current?'hr.attendance_corrected':'hr.attendance_recorded',id)]);return ok({id},201);
 }
 if(path==='/api/hr/leave'&&method==='POST'){
  const b=await readBody(),p=await getStaff(str(b.staff_id,'Staff record',1,160)),requestKey=key(b.request_id),start=validDate(b.start_on,'Start date'),end=validDate(b.end_on,'End date'),reason=str(b.reason,'Administrative reason',3),category=b.category;
  if(!['Annual','Personal','Unpaid','Other'].includes(category))fail(400,'Choose a leave category.');
  const old=await db.one('SELECT * FROM hr_leave_requests WHERE school_id=? AND request_key=?',[school,requestKey]);
  if(old){if(old.staff_id===p.id&&old.start_on===start&&old.end_on===end&&old.category===category&&old.reason===reason&&old.created_by===u.id)return ok({id:old.id,replayed:true});fail(409,'Request identifier was already used for different details.');}
  if(p.status!=='active'||start<p.joined_on||start<today||end<start||Date.parse(end)-Date.parse(start)>30*86400000||Date.parse(end)-Date.parse(today)>365*86400000)fail(400,'Choose 1–31 calendar days starting today or later within the next year for an active employee.');
  if(await db.one("SELECT 1 FROM hr_leave_status WHERE school_id=? AND staff_id=? AND status IN('pending','approved') AND start_on<=? AND end_on>=?",[school,p.id,end,start]))fail(409,'Leave dates overlap an existing pending or approved request.');
  if(await db.one('SELECT 1 FROM hr_attendance_current WHERE school_id=? AND staff_id=? AND day BETWEEN ? AND ?',[school,p.id,start,end]))fail(409,'Leave dates overlap recorded attendance.');
  const id=uuid();await db.batch([op('INSERT INTO hr_leave_requests VALUES(?,?,?,?,?,?,?,?,?,?)',id,school,p.id,requestKey,start,end,category,reason,u.id,now()),audit('hr.leave_requested',id)]);return ok({id},201);
 }
 const decision=path.match(/^\/api\/hr\/leave\/([^/]+)\/decision$/);
 if(decision&&method==='POST'){
  requireAdmin();const r=await getLeave(decision[1]),b=await readBody(),reason=str(b.reason,'Review reason',3),choice=b.decision;
  if(!['approved','rejected'].includes(choice))fail(400,'Choose approve or reject.');
  if(r.created_by===u.id&&!soleAdmin(u))fail(403,'An independent administrator must review this request.');
  const old=await db.one('SELECT * FROM hr_leave_decisions WHERE school_id=? AND request_id=?',[school,r.id]);
  if(old){if(old.decision===choice&&old.reason===reason&&old.actor_id===u.id)return ok({id:r.id,replayed:true});fail(409,'This request already has a final review.');}
  if(r.status!=='pending')fail(409,'This leave request is no longer pending.');
  if(choice==='approved'){
   const p=await getStaff(r.staff_id);if(p.status!=='active'||r.start_on<today)fail(409,'Approval requires active employment and dates not yet started.');
   if(await db.one('SELECT 1 FROM hr_attendance_current WHERE school_id=? AND staff_id=? AND day BETWEEN ? AND ?',[school,r.staff_id,r.start_on,r.end_on]))fail(409,'Resolve conflicting attendance before approving leave.');
  }
  await db.batch([op('INSERT INTO hr_leave_decisions VALUES(?,?,?,?,?,?)',school,r.id,choice,reason,u.id,now()),audit('hr.leave_'+choice,r.id)]);return ok({id:r.id,status:choice},201);
 }
 const cancel=path.match(/^\/api\/hr\/leave\/([^/]+)\/cancel$/);
 if(cancel&&method==='POST'){
  const r=await getLeave(cancel[1]),b=await readBody(),reason=str(b.reason,'Cancellation reason',3);
  const old=await db.one('SELECT * FROM hr_leave_cancellations WHERE school_id=? AND request_id=?',[school,r.id]);
  if(old){if(old.reason===reason&&old.actor_id===u.id)return ok({id:r.id,replayed:true});fail(409,'This leave request was already cancelled.');}
  if(r.status!=='pending'&&!(r.status==='approved'&&r.start_on>today))fail(409,'Only pending leave or approved leave not yet started can be cancelled.');
  await db.batch([op('INSERT INTO hr_leave_cancellations VALUES(?,?,?,?,?)',school,r.id,reason,u.id,now()),audit('hr.leave_cancelled',r.id)]);return ok({id:r.id,status:'cancelled'},201);
 }
 fail(404,'HR route not found.');
}

