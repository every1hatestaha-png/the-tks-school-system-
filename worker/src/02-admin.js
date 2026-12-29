// Shared administrative service used by both the credentialed server and the private demo.
export const schoolDay=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Karachi'});
// Reconstruct the class and status at the beginning of a historical school day.
// Old installations require no backfill: the first movement retains the prior class/status.
// Lists without pages stop here; larger schools use the paged or per-class routes.
const LIST_LIMIT=1000;
export const rosterCTE="WITH roster AS (SELECT s.id,s.school_id,s.name,s.admission_no,s.admitted,CASE WHEN ev.id IS NULL THEN s.class_id ELSE ev.from_class_id END AS class_id,CASE WHEN ev.id IS NULL THEN s.roll ELSE ev.from_roll END AS roll,CASE WHEN ev.id IS NULL THEN s.status ELSE ev.from_status END AS status FROM students s LEFT JOIN student_lifecycle_events ev ON ev.id=(SELECT e.id FROM student_lifecycle_events e WHERE e.school_id=s.school_id AND e.student_id=s.id AND e.effective_on>? ORDER BY e.effective_on LIMIT 1) WHERE s.school_id=? AND s.admitted<=?) ";
export function rosterScope(u,alias='s'){
 if(u.role==='teacher')return {sql:' AND EXISTS(SELECT 1 FROM teacher_classes tc WHERE tc.school_id='+alias+'.school_id AND tc.class_id='+alias+'.class_id AND tc.user_id=?)',args:[u.id]};
 if(['parent','student'].includes(u.role))return {sql:' AND '+alias+'.id=?',args:[u.student_id]};
 return {sql:'',args:[]};
}
export async function adminApi({db,u,path,method,params,readBody,fail,uuid,now,strictDates=false}){
 const school=u.school_id,day=schoolDay(),op=(sql,...args)=>({sql,args}),ok=(data,status=200)=>({status,data});
 const admin=()=>{if(u.role!=='admin')fail(403,'This action is restricted to school administration.')};
 const str=(x,label,max=120)=>{if(typeof x!=='string'||!x.trim()||x.length>max)fail(400,label+' is required (max '+max+' characters).');return x.trim()};
 const int=(x,label,max)=>{if(!Number.isInteger(x)||x<0||x>max)fail(400,label+' is out of range.');return x};
 const validDay=(x,label)=>{if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x)||Number.isNaN(Date.parse(x))||new Date(x).toISOString().slice(0,10)!==x)fail(400,label+' must be a valid date.');return x};
 const audit=(event,id,at=now())=>op('INSERT INTO audit SELECT ?,?,?,?,?,? WHERE changes()>0',uuid(),school,u.id,event,id,at);
 const getStudent=async id=>{const s=await db.one('SELECT * FROM students WHERE school_id=? AND id=?',[school,id]);if(!s)fail(404,'Student not found.');return s};
 const getClass=async id=>{const c=await db.one('SELECT * FROM classes WHERE school_id=? AND id=?',[school,id]);if(!c)fail(404,'Class not found.');return c};
 const capacityGuard=" AND (SELECT COUNT(*) FROM students x WHERE x.school_id=? AND x.class_id=? AND x.status='active' AND x.id<>?)<(SELECT capacity FROM classes WHERE school_id=? AND id=?)";
 const blockedRecords=" AND NOT EXISTS(SELECT 1 FROM attendance a WHERE a.school_id=students.school_id AND a.student_id=students.id AND a.day>=?) AND NOT EXISTS(SELECT 1 FROM marks m JOIN exam_subjects es ON es.school_id=m.school_id AND es.id=m.subject_id JOIN exams e ON e.school_id=es.school_id AND e.id=es.exam_id WHERE m.school_id=students.school_id AND m.student_id=students.id AND e.date>=?)";
 if(path==='/api/students'&&method==='POST'){
  admin();const b=await readBody(),c=await getClass(str(b.class_id,'Class')),id=uuid(),admitted=validDay(b.admitted,'Admission date');
  if(admitted>day)fail(400,'Admission date cannot be in the future.');
  const concession=int(b.concession??0,'Concession',c.monthly_fee),admission=str(b.admission_no,'Admission number',40),name=str(b.name,'Student name'),guardian=str(b.guardian,'Guardian'),roll=str(b.roll,'Roll number',20);
  const details=familyDetails(b,admitted);if(details.error)fail(400,details.error);
  // Contact details are optional here so older clients keep working; the admission form requires them.
  let contact=null;if(b.guardian_phone!=null&&b.guardian_phone!==''){contact=familyGuardian({name:guardian,phone:b.guardian_phone,alt_phone:b.guardian_alt_phone,email:b.guardian_email});if(contact.error)fail(400,contact.error);contact.relation=familyRelation(b.relation);if(!contact.relation)fail(400,'Choose a valid relation.');const same=await db.one('SELECT id,name FROM guardians WHERE school_id=? AND phone=? AND lower(name)=lower(?)',[school,contact.phone,contact.name]);contact.id=same?.id||uuid();contact.existing=same?.name}
  const enrolled=' WHERE EXISTS(SELECT 1 FROM students WHERE school_id=? AND id=?)';
  const why=concession?controlReason(b.reason,fail):'';
  // A concession starts only after a second person approves it.
  const result=await db.batch([op("INSERT INTO students SELECT ?,?,?,?,?,?,?,'active',0,? FROM classes c WHERE c.school_id=? AND c.id=? AND c.monthly_fee>=?"+capacityGuard,id,school,c.id,admission,name,guardian,roll,admitted,school,c.id,concession,school,c.id,id,school,c.id),audit('student.admitted',id),
   {sql:'INSERT INTO student_profiles SELECT ?,?,?,?,?,?'+enrolled,args:[id,school,details.date_of_birth,details.gender,details.address,now(),school,id]},
   ...(contact?[...(contact.existing?[]:[{sql:'INSERT INTO guardians SELECT ?,?,?,?,?,?,?'+enrolled,args:[contact.id,school,contact.name,contact.phone,contact.alt_phone,contact.email,now(),school,id]}]),{sql:'INSERT INTO student_guardians SELECT ?,?,?,?,1,1'+enrolled,args:[school,id,contact.id,contact.relation,school,id]}]:[]),
   ...(concession?[{sql:"INSERT INTO control_requests SELECT ?,?,'student_concession',?,0,?,NULL,NULL,?,?,? WHERE EXISTS(SELECT 1 FROM students WHERE school_id=? AND id=?)",args:[uuid(),school,id,concession,why,u.id,now(),school,id]}]:[])]);
  if(!result[0].changes)fail(409,'Class capacity or tuition changed. Reload and try again.');
  return ok({id,...(contact?.existing?{linked_family:contact.existing}:{}),...(concession?{pending_approval:true}:{})},201);
 }
 const movement=path.match(/^\/api\/students\/([^/]+)\/lifecycle$/);
 if(movement){
  admin();const s=await getStudent(movement[1]);
  if(method==='GET'){
   const events=await db.all('SELECT e.*,f.grade AS from_grade,f.section AS from_section,t.grade AS to_grade,t.section AS to_section,u.name AS actor FROM student_lifecycle_events e JOIN classes f ON f.school_id=e.school_id AND f.id=e.from_class_id JOIN classes t ON t.school_id=e.school_id AND t.id=e.to_class_id JOIN users u ON u.school_id=e.school_id AND u.id=e.actor_id WHERE e.school_id=? AND e.student_id=? ORDER BY e.effective_on DESC',[school,s.id]);
   const first=events.at(-1),initial=await getClass(first?.from_class_id||s.class_id);
   return ok({student:s,events,admission:{date:s.admitted,class_id:initial.id,grade:initial.grade,section:initial.section,roll:first?.from_roll||s.roll}});
  }
  if(method==='POST'){
   const b=await readBody(),kind=b.kind,reason=str(b.reason,'Reason',300),id=uuid();
   if(!['transfer','promotion','withdrawal','reactivation'].includes(kind))fail(400,'Invalid enrollment action.');
   if((kind==='reactivation')!==(s.status==='inactive'))fail(409,'The action does not match the current enrollment status.');
   let c=await getClass(s.class_id),roll=s.roll,status=kind==='withdrawal'?'inactive':'active';
   if(['transfer','promotion','reactivation'].includes(kind)){
    c=await getClass(str(b.class_id,'Destination class'));roll=str(b.roll,'Roll number',20);
    if(kind==='transfer'&&c.id===s.class_id)fail(400,'Choose another section.');
    if(kind==='promotion'){
     const rank=g=>g.toLowerCase().includes('nursery')?-2:g.toLowerCase().startsWith('kg')?-1:Number(g.match(/\d+/)?.[0]||0);
     if(rank(c.grade)<=rank((await getClass(s.class_id)).grade))fail(400,'Promotion requires a higher grade. Use transfer for section changes.');
    }
    if(s.concession>c.monthly_fee)fail(409,'Adjust the concession before moving to a lower tuition section.');
   }
   if(await db.one('SELECT id FROM student_lifecycle_events WHERE school_id=? AND student_id=? AND effective_on=?',[school,s.id,day]))fail(409,'An enrollment movement already exists for today. Only one movement per school day is allowed.');
   const guard="UPDATE students SET class_id=?,roll=?,status=? WHERE school_id=? AND id=? AND class_id=? AND roll=? AND status=? AND concession=? AND admitted<=? AND NOT EXISTS(SELECT 1 FROM student_lifecycle_events e WHERE e.school_id=students.school_id AND e.student_id=students.id AND e.effective_on>=?)"+blockedRecords+(status==='active'?' AND concession<=(SELECT monthly_fee FROM classes WHERE school_id=? AND id=?)'+capacityGuard:'');
   const args=[c.id,roll,status,school,s.id,s.class_id,s.roll,s.status,s.concession,day,day,day,day,...(status==='active'?[school,c.id,school,c.id,s.id,school,c.id]:[])];
   const result=await db.batch([op(guard,...args),op('INSERT INTO student_lifecycle_events SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE changes()>0',id,school,s.id,kind,s.class_id,c.id,s.roll,roll,s.status,status,day,reason,u.id,now()),audit('student.'+kind,s.id)]);
   if(!result[0].changes)fail(409,'Movement blocked: check destination capacity, enrollment changes, or attendance/marks already recorded on or after today. Existing records are protected.');
   return ok({id,effective_on:day});
  }
 }
 if(path==='/api/attendance/history'&&method==='GET'){
  admin();const id=str(params.get('student_id'),'Student ID'),d=validDay(params.get('date'),'Attendance date');await getStudent(id);
  const entries=await db.all('SELECT r.prior_status,r.new_status,r.kind,r.recorded_at,u.name AS actor FROM attendance_revisions r JOIN users u ON u.school_id=r.school_id AND u.id=r.actor_id WHERE r.school_id=? AND r.student_id=? AND r.day=? ORDER BY r.recorded_at,r.id',[school,id,d]);
  return ok({student_id:id,date:d,entries});
 }
 if(path==='/api/attendance'&&method==='GET'){
  if(!['admin','teacher','student','parent'].includes(u.role))fail(403,'Attendance is not available for this role.');
  const d=validDay(params.get('date')||day,'Attendance date'),cls=params.get('class_id'),q=rosterScope(u),staffRole=['admin','teacher'].includes(u.role);
  // One line per class, so a large school can see which registers are still open.
  if(params.get('summary')==='1'){if(!staffRole)fail(403,'Class totals are for teachers and administrators.');return ok(await db.all(rosterCTE+"SELECT c.id AS class_id,c.grade,c.section,COUNT(*) AS students,COUNT(a.status) AS marked,COALESCE(SUM(a.status IN('Present','Late')),0) AS came,COALESCE(SUM(a.status='Absent'),0) AS absent FROM roster s JOIN classes c ON c.school_id=s.school_id AND c.id=s.class_id LEFT JOIN attendance a ON a.school_id=s.school_id AND a.student_id=s.id AND a.day=? WHERE s.status='active'"+q.sql+' GROUP BY c.id',[d,school,d,d,...q.args]))}
  if(staffRole&&!cls&&(await db.one(rosterCTE+"SELECT COUNT(*) n FROM roster s WHERE s.status='active'"+q.sql,[d,school,d,...q.args])).n>LIST_LIMIT)fail(413,'Choose a class. This school is too large to show every student at once.');
  return ok(await db.all(rosterCTE+"SELECT s.id,s.name,s.admission_no,s.roll,s.class_id,c.grade,c.section,a.status,a.source FROM roster s JOIN classes c ON c.school_id=s.school_id AND c.id=s.class_id LEFT JOIN attendance a ON a.school_id=s.school_id AND a.student_id=s.id AND a.day=? WHERE s.status='active'"+q.sql+(cls?' AND s.class_id=?':'')+' ORDER BY c.grade,c.section,s.roll',[d,school,d,d,...q.args,...(cls?[cls]:[])]));
 }
 if(path==='/api/attendance'&&method==='POST'){
  if(!['admin','teacher'].includes(u.role))fail(403,'Not allowed to mark attendance.');
  const b=await readBody(),d=validDay(b.date,'Attendance date'),q=rosterScope(u);
  if(strictDates&&d>day)fail(400,'Attendance cannot be recorded for a future day.');
  if(!Array.isArray(b.entries)||!b.entries.length||b.entries.length>500)fail(400,'Provide 1–500 attendance records.');
  const roster=await db.all(rosterCTE+"SELECT s.id FROM roster s WHERE s.status='active'"+q.sql,[d,school,d,...q.args]),ids=new Set(roster.map(s=>s.id)),seen=new Set(),rows=[];
  for(const ent of b.entries){
   if(!ent||typeof ent!=='object'||Array.isArray(ent))fail(400,'Invalid attendance record.');
   if(!ids.has(ent.student_id))fail(404,'Student is not enrolled in an authorized class on that date.');
   if(seen.has(ent.student_id)||!['Present','Absent','Late','Leave'].includes(ent.status))fail(400,'Invalid or duplicate attendance record.');
   seen.add(ent.student_id);rows.push([school,ent.student_id,d,ent.status,'Manual',u.id,now()]);
  }
  if(d<attendanceOpenFrom()){const r=await attendanceRequest({db,u,day:d,rows,reason:controlReason(b.reason,()=>fail(400,'Attendance for '+d+' is locked. Give a reason of 3–300 characters so another administrator can review the change.')),fail,uuid,now});return ok(r,201)}
  const ops=[];
  for(let i=0;i<rows.length;i+=12){const chunk=rows.slice(i,i+12);ops.push(op('INSERT INTO attendance VALUES '+chunk.map(()=>'(?,?,?,?,?,?,?)').join(',')+' ON CONFLICT(school_id,student_id,day) DO UPDATE SET status=excluded.status,source=excluded.source,marked_by=excluded.marked_by,updated_at=excluded.updated_at WHERE attendance.status<>excluded.status',...chunk.flat()));}
  await db.batch([...ops,audit('attendance.saved',d)]);return ok({count:rows.length});
 }
 if(path==='/api/admin/enrollment-report'&&method==='GET'){
  admin();
  const rows=await db.all("SELECT c.id,c.grade,c.section,c.room,c.capacity,COUNT(CASE WHEN s.status='active' THEN 1 END) AS active,COUNT(CASE WHEN s.status='inactive' THEN 1 END) AS inactive FROM classes c LEFT JOIN students s ON s.school_id=c.school_id AND s.class_id=c.id WHERE c.school_id=? GROUP BY c.id ORDER BY c.grade,c.section",[school]);
  return ok(rows);
 }
 if(path==='/api/staff'&&method==='GET'){
  admin();return ok(await db.all('SELECT p.*,u.name AS account_name,u.active AS account_active FROM staff_profiles p LEFT JOIN users u ON u.school_id=p.school_id AND u.id=p.user_id WHERE p.school_id=? ORDER BY p.status,p.name',[school]));
 }
 const staffMatch=path.match(/^\/api\/staff\/([^/]+)$/);
 if((path==='/api/staff'&&method==='POST')||(staffMatch&&method==='PATCH')){
  admin();const b=await readBody(),id=staffMatch?staffMatch[1]:uuid(),old=staffMatch?await db.one('SELECT * FROM staff_profiles WHERE school_id=? AND id=?',[school,id]):null,changedAt=now();
  if(staffMatch&&!old)fail(404,'Staff profile not found.');
  if(old&&typeof b.active==='boolean'){
   if((old.status==='active')===b.active)return ok({id,replayed:true});
   if(!b.active&&old.user_id&&await db.one('SELECT 1 FROM users WHERE school_id=? AND id=? AND active=1',[school,old.user_id]))fail(409,'Disable the linked account in User access before archiving this staff record.');
   await db.batch([op('UPDATE staff_profiles SET status=?,updated_at=? WHERE school_id=? AND id=?',b.active?'active':'inactive',changedAt,school,id),audit(b.active?'staff.reactivated':'staff.archived',id,changedAt)]);return ok({id});
  }
  const number=str(b.staff_no,'Staff number',40),name=str(b.name,'Staff name'),designation=str(b.designation,'Designation',80),providedDepartment=str(b.department,'Department',80),joined=validDay(b.joined_on,'Joining date'),userId=b.user_id?str(b.user_id,'Staff account'):null;
  const existingDept=await db.one('SELECT name,active FROM hr_departments WHERE school_id=? AND name=? COLLATE NOCASE',[school,providedDepartment]),department=existingDept?.name||providedDepartment;
  if(existingDept&&!existingDept.active&&(!old||old.status==='active'||old.department.toLowerCase()!==department.toLowerCase()))fail(409,'Choose an active department.');
  if(joined>day)fail(400,'Joining date cannot be in the future.');
  if(userId&&!await db.one("SELECT id FROM users WHERE school_id=? AND id=? AND role IN('teacher','accountant')",[school,userId]))fail(404,'Staff account not found.');
  const write=old?op('UPDATE staff_profiles SET staff_no=?,name=?,designation=?,department=?,joined_on=?,user_id=?,updated_at=? WHERE school_id=? AND id=?',number,name,designation,department,joined,userId,changedAt,school,id):op("INSERT INTO staff_profiles VALUES(?,?,?,?,?,?,?,'active',?,?)",id,school,number,name,designation,department,joined,userId,changedAt);
  await db.batch([write,audit(old?'staff.updated':'staff.created',id,changedAt)]);return ok({id},old?200:201);
 }
 return null;
}

