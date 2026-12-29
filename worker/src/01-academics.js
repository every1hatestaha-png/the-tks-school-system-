// Shared academic routes used by both the credentialed server and private staging.
// The caller authenticates the user and provides a tenant-scoped SQL adapter.
export async function academicApi({db,u,path,method,params,readBody,fail,uuid,now}){
 const routes=/^\/api\/(teachers|timetable|homework)(?:\/|$)/;
 if(!routes.test(path))return null;
 const school=u.school_id, isAdmin=u.role==='admin',isTeacher=u.role==='teacher', family=['student','parent'].includes(u.role);
 const ok=(data,status=200)=>({data,status}), at=(sql,args=[])=>({sql,args});
 const required=(v,label,max=120)=>{if(typeof v!=='string'||!v.trim()||v.trim().length>max)fail(400,label+' is required (max '+max+' characters).');return v.trim()};
 const validDay=(v)=>{if(typeof v!=='string'||!/^\d{4}-\d\d-\d\d$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)fail(400,'Enter a valid due date.');return v};
 const number=(v,min,max,label)=>{if(!Number.isInteger(v)||v<min||v>max)fail(400,label+' is invalid.');return v};
 const requireAdmin=()=>{if(!isAdmin)fail(403,'Only administration can manage this record.')};
 const requireAcademic=()=>{if(!isAdmin&&!isTeacher&&!family)fail(403,'Academic records are unavailable for this role.')};
 const audit=(event,id,conditional=false)=>at('INSERT INTO audit SELECT ?,?,?,?,?,?'+(conditional?' WHERE changes()>0':''),[uuid(),school,u.id,event,id,now()]);
 const assertClass=async id=>{const row=await db.one('SELECT id FROM classes WHERE school_id=? AND id=?',[school,id]);if(!row)fail(404,'Class section not found.');if(isTeacher&&!await db.one('SELECT class_id FROM teacher_classes WHERE school_id=? AND user_id=? AND class_id=?',[school,u.id,id]))fail(403,'This class is not assigned to you.');return id};
 const assertTeacher=async id=>{const row=await db.one("SELECT id FROM users WHERE school_id=? AND id=? AND role='teacher' AND active=1",[school,id]);if(!row)fail(404,'Teacher not found.');return id};
 const changes=r=>Number(r[0]?.changes||0);
 if(path==='/api/teachers'&&method==='GET'){
  requireAdmin();const teachers=await db.all("SELECT id,name,email FROM users WHERE school_id=? AND role='teacher' AND active=1 ORDER BY name",[school]);
  const allocations=await db.all("SELECT t.user_id,t.class_id,c.grade,c.section FROM teacher_classes t JOIN classes c ON c.school_id=t.school_id AND c.id=t.class_id WHERE t.school_id=? ORDER BY c.grade,c.section",[school]);
  return ok(teachers.map(t=>({...t,classes:allocations.filter(c=>c.user_id===t.id)})));
 }
 const assignment=path.match(/^\/api\/teachers\/([^/]+)\/assignments$/);
 if(assignment&&method==='POST'){
  requireAdmin();const teacher=await assertTeacher(assignment[1]),b=await readBody(),cls=await assertClass(required(b.class_id,'Class'));
  if(typeof b.assigned!=='boolean')fail(400,'Choose an assignment action.');
  if(b.assigned){const r=await db.batch([at('INSERT OR IGNORE INTO teacher_classes VALUES(?,?,?)',[school,teacher,cls]),audit('teacher.class_assigned',teacher,true)]);return ok({ok:true,changed:changes(r)>0})}
  const r=await db.batch([at("DELETE FROM teacher_classes WHERE school_id=? AND user_id=? AND class_id=? AND NOT EXISTS(SELECT 1 FROM school_timetable WHERE school_id=? AND teacher_id=? AND class_id=? AND archived=0)",[school,teacher,cls,school,teacher,cls]),audit('teacher.class_unassigned',teacher,true)]);
  if(!changes(r)&&await db.one('SELECT user_id FROM teacher_classes WHERE school_id=? AND user_id=? AND class_id=?',[school,teacher,cls]))fail(409,'Archive this teacher’s timetable periods for the class before removing access.');
  return ok({ok:true,changed:changes(r)>0});
 }
 if(path==='/api/timetable'&&method==='GET'){
  requireAcademic();let sql="SELECT t.*,c.grade,c.section,v.name AS teacher_name FROM school_timetable t JOIN classes c ON c.school_id=t.school_id AND c.id=t.class_id JOIN users v ON v.school_id=t.school_id AND v.id=t.teacher_id WHERE t.school_id=? AND t.archived=0",args=[school];
  if(isTeacher){sql+=" AND t.teacher_id=? AND EXISTS(SELECT 1 FROM teacher_classes tc WHERE tc.school_id=t.school_id AND tc.user_id=? AND tc.class_id=t.class_id)";args.push(u.id,u.id)}
  if(family){sql+=" AND EXISTS(SELECT 1 FROM students s WHERE s.school_id=t.school_id AND s.class_id=t.class_id AND s.status='active' AND s.id=?)";args.push(u.student_id)}
  if(params.get('class_id')){sql+=' AND t.class_id=?';args.push(params.get('class_id'))}
  return ok(await db.all(sql+' ORDER BY t.weekday,t.start_min,c.grade,c.section',args));
 }
 const period=path.match(/^\/api\/timetable\/([^/]+)$/);
 if((path==='/api/timetable'&&method==='POST')||(period&&method==='PATCH')){
  requireAdmin();const b=await readBody(),id=period?period[1]:uuid();
  if(period&&b.archived===true){const r=await db.batch([at('UPDATE school_timetable SET archived=1 WHERE school_id=? AND id=? AND archived=0',[school,id]),audit('timetable.archived',id,true)]);if(!changes(r))fail(404,'Period not found.');return ok({ok:true})}
  const cls=await assertClass(required(b.class_id,'Class')),teacher=await assertTeacher(required(b.teacher_id,'Teacher')),subject=required(b.subject,'Subject',70),weekday=number(b.weekday,1,6,'Day'),start=number(b.start_min,0,1439,'Start time'),end=number(b.end_min,1,1439,'End time'),room=required(b.room,'Room',50);
  if(end<=start)fail(400,'End time must follow start time.');
  if(period&&!await db.one('SELECT id FROM school_timetable WHERE school_id=? AND id=? AND archived=0',[school,id]))fail(404,'Period not found.');
  const guard="EXISTS(SELECT 1 FROM teacher_classes WHERE school_id=? AND user_id=? AND class_id=?) AND NOT EXISTS(SELECT 1 FROM school_timetable WHERE school_id=? AND archived=0 AND weekday=? AND start_min<? AND end_min>? AND (class_id=? OR teacher_id=? OR lower(room)=lower(?)) AND id<>?)",ga=[school,teacher,cls,school,weekday,end,start,cls,teacher,room,id];
  const operation=period?at('UPDATE school_timetable SET class_id=?,teacher_id=?,subject=?,weekday=?,start_min=?,end_min=?,room=? WHERE school_id=? AND id=? AND archived=0 AND '+guard,[cls,teacher,subject,weekday,start,end,room,school,id,...ga]):at('INSERT INTO school_timetable SELECT ?,?,?,?,?,?,?,?,?,0,? WHERE '+guard,[id,school,cls,teacher,subject,weekday,start,end,room,now(),...ga]);
  const r=await db.batch([operation,audit(period?'timetable.updated':'timetable.created',id,true)]);
  if(!changes(r))fail(409,'Teacher must be assigned to the section. A teacher, class or room may already be booked at this time.');
  return ok({id},period?200:201);
 }
 if(path==='/api/homework'&&method==='GET'){
  requireAcademic();let sql="SELECT h.*,c.grade,c.section,v.name AS author_name FROM school_homework h JOIN classes c ON c.school_id=h.school_id AND c.id=h.class_id JOIN users v ON v.school_id=h.school_id AND v.id=h.author_id WHERE h.school_id=? AND h.archived=0",args=[school];
  if(isTeacher){sql+=' AND EXISTS(SELECT 1 FROM teacher_classes tc WHERE tc.school_id=h.school_id AND tc.user_id=? AND tc.class_id=h.class_id)';args.push(u.id)}
  if(family){sql+=" AND EXISTS(SELECT 1 FROM students s WHERE s.school_id=h.school_id AND s.class_id=h.class_id AND s.status='active' AND s.id=?)";args.push(u.student_id)}
  if(params.get('class_id')){sql+=' AND h.class_id=?';args.push(params.get('class_id'))}
  return ok(await db.all(sql+' ORDER BY h.due_on DESC,h.created_at DESC,h.id LIMIT 200',args));
 }
 const hw=path.match(/^\/api\/homework\/([^/]+)$/);
 if((path==='/api/homework'&&method==='POST')||(hw&&method==='PATCH')){
  if(!isAdmin&&!isTeacher)fail(403,'Only administration and teachers can manage homework.');
  const b=await readBody(),id=hw?hw[1]:uuid(),old=hw?await db.one('SELECT * FROM school_homework WHERE school_id=? AND id=? AND archived=0',[school,id]):null;
  if(hw&&!old)fail(404,'Homework not found.');if(old){await assertClass(old.class_id);if(!isAdmin&&old.author_id!==u.id)fail(403,'Only the author or administrator can edit this homework.')}
  if(old&&b.archived===true){const r=await db.batch([at('UPDATE school_homework SET archived=1,updated_at=? WHERE school_id=? AND id=? AND archived=0'+(isTeacher?' AND author_id=? AND EXISTS(SELECT 1 FROM teacher_classes tc WHERE tc.school_id=school_homework.school_id AND tc.class_id=school_homework.class_id AND tc.user_id=?)':''),[now(),school,id,...(isTeacher?[u.id,u.id]:[])]),audit('homework.archived',id,true)]);if(!changes(r))fail(409,'Homework access changed.');return ok({ok:true})}
  const cls=await assertClass(required(b.class_id,'Class')),subject=required(b.subject,'Subject',70),title=required(b.title,'Title',100),instructions=required(b.instructions,'Instructions',1200),due=validDay(b.due_on),ts=now();
  if(old&&cls!==old.class_id)fail(400,'Create a new diary entry to share homework with another class.');
  const check=isTeacher?' AND EXISTS(SELECT 1 FROM teacher_classes WHERE school_id=? AND user_id=? AND class_id=?)':'',args=isTeacher?[school,u.id,cls]:[];
  const op=old?at('UPDATE school_homework SET subject=?,title=?,instructions=?,due_on=?,updated_at=? WHERE school_id=? AND id=? AND archived=0'+check,[subject,title,instructions,due,ts,school,id,...args]):at('INSERT INTO school_homework SELECT ?,?,?,?,?,?,?,?,0,?,? WHERE 1=1'+check,[id,school,cls,u.id,subject,title,instructions,due,ts,ts,...args]);
  const r=await db.batch([op,audit(old?'homework.updated':'homework.created',id,true)]);
  if(!changes(r))fail(409,'Homework access changed.');return ok({id},old?200:201);
 }
 fail(404,'Academic route not found.');
}

