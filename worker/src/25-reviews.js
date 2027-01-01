// Second-person review of results, corrections to published marks, and attendance older than three days.
// Database triggers enforce the same rules and apply an approved change in the same transaction.
const ATTENDANCE_OPEN_DAYS=3;
const attendanceOpenFrom=()=>new Date(Date.now()+18000000-ATTENDANCE_OPEN_DAYS*86400000).toISOString().slice(0,10);
export const gradeFor=(bands,got,total)=>bands?.length&&total?[...bands].sort((a,b)=>b.min_percent-a.min_percent).find(b=>got*100>=b.min_percent*total)?.label??null:null;
// Rounded down, so the printed percentage never reaches a grade the marks did not earn.
const percentOf=(got,total)=>total?Math.floor(got*1000/total)/10:0;
async function examReview(db,u,exam,subjects,students,marks){
 const home=family(u),last=home&&!exam.published?null:await one(db,"SELECT r.id,r.status,r.reason,r.decision_reason,r.grading,r.created_by,r.created_at,r.decided_at,m.name AS maker_name,d.name AS checker_name FROM academic_request_status r JOIN users m ON m.id=r.created_by LEFT JOIN users d ON d.id=r.decided_by WHERE r.school_id=? AND r.exam_id=? AND r.kind='result' ORDER BY r.created_at DESC,r.seq DESC LIMIT 1",[u.school_id,exam.id]);
 const grading=exam.published&&last?.grading?JSON.parse(last.grading):[],total=subjects.reduce((n,s)=>n+s.total,0),max=new Map(subjects.map(s=>[s.id,s.total]));
 const corrections=exam.published?await all(db,"SELECT r.id,r.subject_id,r.student_id,r.old_value,r.new_value,r.reason,r.status,r.created_at,r.decided_at,m.name AS maker_name,d.name AS checker_name FROM academic_request_status r JOIN users m ON m.id=r.created_by LEFT JOIN users d ON d.id=r.decided_by WHERE r.school_id=? AND r.exam_id=? AND r.kind='mark'"+(home?" AND r.student_id=? AND r.status='approved'":'')+' ORDER BY r.created_at DESC,r.seq DESC LIMIT 500',[u.school_id,exam.id,...(home?[u.student_id]:[])]):[];
 const {review_status,...rest}=exam;
 return {exam:{...rest,...(home?{}:{review_status})},grading,
  marks:marks.map(({original,...m})=>({...m,...(home?{}:original===m.obtained?{}:{original}),grade:gradeFor(grading,m.obtained,max.get(m.subject_id))})),
  results:exam.published?students.map(s=>{const mine=marks.filter(m=>m.student_id===s.id),got=mine.reduce((n,m)=>n+m.obtained,0),fixed=corrections.filter(c=>c.student_id===s.id&&c.status==='approved');return {student_id:s.id,obtained:got,total,percent:percentOf(got,total),grade:gradeFor(grading,got,total),revised_on:fixed.length?new Date(Date.parse(fixed.reduce((a,c)=>c.decided_at>a?c.decided_at:a,''))+18000000).toISOString().slice(0,10):null}}):[],
  ...(home?{}:{corrections,review:last&&(({grading,...r})=>({...r,can_withdraw:r.status==='pending'&&r.created_by===u.id}))(last)})};
}
async function attendanceRequest({db,u,day,rows,reason,fail,uuid,now}){
 const school=u.school_id,id=uuid(),have=new Map((await db.all('SELECT student_id,status FROM attendance WHERE school_id=? AND day=? AND student_id IN(SELECT value FROM json_each(?))',[school,day,JSON.stringify(rows.map(r=>r[1]))])).map(x=>[x.student_id,x.status]));
 const items=rows.filter(r=>have.get(r[1])!==r[3]).map(r=>({s:r[1],from:have.get(r[1])??null,to:r[3]}));if(!items.length)fail(409,'Nothing would change. The record already has these statuses.');
 await db.batch([{sql:"INSERT INTO academic_requests VALUES(?,?,'attendance',NULL,NULL,NULL,NULL,NULL,?,?,?,?)",args:[id,school,day,reason,u.id,now()]},
  {sql:"INSERT INTO academic_attendance_items SELECT ?,?,json_extract(value,'$.s'),?,json_extract(value,'$.from'),json_extract(value,'$.to') FROM json_each(?)",args:[id,school,day,JSON.stringify(items)]},
  {sql:'INSERT INTO audit VALUES(?,?,?,?,?,?)',args:[uuid(),school,u.id,'attendance.correction_requested',day,now()]}]);
 return {id,count:items.length,pending_approval:true};
}
export async function reviewsApi({db,u,path,method,readBody,fail,uuid,now}){
 const fix=path.match(/^\/api\/exams\/([^/]+)\/corrections$/);
 if(!fix&&path!=='/api/reviews'&&!path.startsWith('/api/reviews/'))return null;
 if(!['admin','teacher'].includes(u.role))fail(403,'Academic reviews are for teachers and administrators.');
 const school=u.school_id,ok=(data,status=200)=>({data,status}),audit=(event,id)=>({sql:'INSERT INTO audit VALUES(?,?,?,?,?,?)',args:[uuid(),school,u.id,event,id,now()]});
 if(fix&&method==='POST'){
  const b=await readBody(),reason=controlReason(b.reason,fail);
  const m=await db.one("SELECT m.obtained,s.total,e.published FROM exams e JOIN exam_subjects s ON s.school_id=e.school_id AND s.exam_id=e.id JOIN marks_current m ON m.school_id=s.school_id AND m.subject_id=s.id WHERE e.school_id=? AND e.id=? AND s.id=? AND m.student_id=?"+(u.role==='teacher'?' AND EXISTS(SELECT 1 FROM teacher_classes t WHERE t.school_id=e.school_id AND t.class_id=e.class_id AND t.user_id=?)':''),[school,fix[1],String(b.subject_id??''),String(b.student_id??''),...(u.role==='teacher'?[u.id]:[])]);
  if(!m)fail(404,'Published mark not found.');if(!m.published)fail(409,'This result is not published yet. Change the mark directly.');
  if(!Number.isInteger(b.obtained)||b.obtained<0||b.obtained>m.total)fail(400,'Enter whole marks from 0 to '+m.total+'.');if(b.obtained===m.obtained)fail(409,'The record already has this mark.');
  const id=uuid();await db.batch([{sql:"INSERT INTO academic_requests VALUES(?,?,'mark',?,?,?,?,?,NULL,?,?,?)",args:[id,school,fix[1],b.subject_id,b.student_id,m.obtained,b.obtained,reason,u.id,now()]},audit('marks.correction_requested',fix[1])]);
  return ok({id,pending_approval:true},201);
 }
 // Teachers see their own requests; administrators see the whole school.
 const mine=u.role==='admin'?'':' AND r.created_by=?',scope=u.role==='admin'?[]:[u.id];
 if(path==='/api/reviews'&&method==='GET'){
  const list=(where,limit)=>db.all(`SELECT r.id,r.kind,r.exam_id,r.day,r.old_value,r.new_value,r.reason,r.status,r.created_at,r.decision_reason,r.decided_at,m.name AS maker_name,d.name AS checker_name,
   e.name AS exam_name,c.grade||' '||c.section AS class_name,s.name||' · '||s.admission_no AS student_name,q.name AS subject_name,q.total,
   (SELECT COUNT(*) FROM academic_attendance_items i WHERE i.request_id=r.id) AS items,
   (?=0 AND r.kind='result' AND EXISTS(SELECT 1 FROM audit a WHERE a.school_id=r.school_id AND a.entity_id=r.exam_id AND a.event='exam.marks_saved' AND a.actor_id=?)) AS entered_marks,
   (r.status='pending' AND ?='admin' AND (r.created_by<>? OR ?=1)) AS can_decide,(r.status='pending' AND r.created_by=?) AS can_withdraw
   FROM academic_request_status r JOIN users m ON m.id=r.created_by LEFT JOIN users d ON d.id=r.decided_by LEFT JOIN exams e ON e.school_id=r.school_id AND e.id=r.exam_id LEFT JOIN classes c ON c.school_id=e.school_id AND c.id=e.class_id
   LEFT JOIN students s ON s.school_id=r.school_id AND s.id=r.student_id LEFT JOIN exam_subjects q ON q.school_id=r.school_id AND q.id=r.subject_id WHERE r.school_id=?${mine} AND ${where} LIMIT ${limit}`,[Number(soleAdmin(u)),u.id,u.role,u.id,Number(soleAdmin(u)),u.id,school,...scope]);
  const [pending,recent,policy,total]=await Promise.all([list("r.status='pending' ORDER BY r.created_at,r.id",200),list("r.status<>'pending' ORDER BY r.decided_at DESC,r.id",50),
   db.one("SELECT json_array_length(p.payload,'$.grading_bands') n FROM institution_config_status p JOIN schools x ON x.id=p.school_id AND x.session=p.school_session WHERE p.school_id=? AND p.status='approved' ORDER BY p.revision DESC LIMIT 1",[school]),
   db.one("SELECT COUNT(*) n FROM academic_request_status r WHERE r.school_id=?"+mine+" AND r.status='pending'",[school,...scope])]);
  return ok({pending,recent,pending_total:total.n,has_grading:!!policy?.n});
 }
 const item=path.match(/^\/api\/reviews\/([^/]+)(\/decision)?$/);if(!item)fail(404,'Review route not found.');
 const r=await db.one('SELECT r.* FROM academic_request_status r WHERE r.school_id=? AND r.id=?'+mine,[school,item[1],...scope]);if(!r)fail(404,'Approval request not found.');
 if(!item[2]&&method==='GET')return ok({id:r.id,kind:r.kind,items:await db.all('SELECT s.name,s.admission_no,i.old_status,i.new_status FROM academic_attendance_items i JOIN students s ON s.school_id=i.school_id AND s.id=i.student_id WHERE i.request_id=? ORDER BY s.name,s.id',[r.id])});
 if(item[2]&&method==='POST'){
  const b=await readBody(),decision=b.decision,reason=controlReason(b.reason,fail);if(!['approved','rejected','withdrawn'].includes(decision))fail(400,'Approve, reject or withdraw the request.');
  if(r.status!=='pending')fail(409,'This request already has a final decision. Refresh the list.');
  if(decision==='withdrawn'?r.created_by!==u.id:u.role!=='admin'||r.created_by===u.id&&!soleAdmin(u))fail(403,'A different administrator must review this.');
  const event=r.kind==='result'?'exam.'+{approved:'published',rejected:'returned',withdrawn:'withdrawn'}[decision]:(r.kind==='mark'?'marks':'attendance')+'.correction_'+decision;
  await db.batch([{sql:"INSERT INTO academic_decisions SELECT ?,?,?,?,"+(r.kind==='result'&&decision==='approved'?"(SELECT CASE WHEN json_array_length(p.payload,'$.grading_bands')>0 THEN json_extract(p.payload,'$.grading_bands') END FROM institution_config_status p JOIN schools x ON x.id=p.school_id AND x.session=p.school_session WHERE p.school_id=? AND p.status='approved' ORDER BY p.revision DESC LIMIT 1)":'NULLIF(?,?)')+',?,?',args:[r.id,school,decision,reason,...(r.kind==='result'&&decision==='approved'?[school]:['','']),u.id,now()]},audit(event,r.kind==='attendance'?r.day:r.exam_id)]);
  return ok({status:decision},201);
 }
 fail(404,'Review route not found.');
}
