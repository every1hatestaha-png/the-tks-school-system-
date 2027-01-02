// One page for a student, one for a staff member, and the cash book: the records other pages keep, brought together.
/** @param {{db:any,u:any,path:string,method:string,params:URLSearchParams,readBody:()=>Promise<any>,fail:any,uuid:()=>string,now:()=>string,challansOf:(id:string)=>Promise<any[]>}} input */
async function connectedApi({db,u,path,method,params,readBody,fail,uuid,now,challansOf}){
 const school=u.school_id,today=currentDay(),current=today.slice(0,7),office=['admin','accountant'].includes(u.role),ok=(data,status=200)=>({status,data}),op=(sql,...args)=>({sql,args});
 const audit=(event,id)=>op('INSERT INTO audit VALUES(?,?,?,?,?,?)',uuid(),school,u.id,event,id,now());
 const staffOnly=()=>{if(!['admin','accountant','teacher'].includes(u.role))fail(403,'This page is for school staff.')},officeOnly=()=>{if(!office)fail(403,'This page is for the school office.')};
 const pupil=async id=>{const [scope,args]=/** @type {[string,any[]]} */(studentScope(u)),s=await db.one('SELECT s.id,s.name,s.admission_no,s.roll,s.status,s.admitted,s.guardian,s.concession,s.class_id,c.grade,c.section,c.monthly_fee FROM students s JOIN classes c ON c.school_id=s.school_id AND c.id=s.class_id WHERE s.school_id=? AND s.id=?'+scope,[school,id,...args]);if(!s)fail(404,'Student not found.');return s};

 if(path==='/api/students/owing'&&method==='GET'){
  staffOnly();const ids=(params.get('ids')||'').split(',').filter(Boolean);if(!ids.length||ids.length>100)fail(400,'Choose 1–100 students.');const [scope,args]=/** @type {[string,any[]]} */(studentScope(u));
  return ok(await db.all(`WITH i AS MATERIALIZED(SELECT t.id,t.student_id,t.net_total AS total FROM finance_invoice_totals t WHERE t.school_id=?1 AND t.student_id IN(SELECT s.id FROM students s WHERE s.school_id=?1 AND s.id IN(SELECT value FROM json_each(?2))${scope.replace('?','?3')})),
   p AS MATERIALIZED(SELECT challan_id,SUM(amount) AS paid FROM finance_invoice_payment_events WHERE school_id=?1 AND challan_id IN(SELECT id FROM i) GROUP BY challan_id)
   SELECT i.student_id,COUNT(*) AS challans,SUM(i.total-COALESCE(p.paid,0)) AS owed FROM i LEFT JOIN p ON p.challan_id=i.id GROUP BY i.student_id`,[school,JSON.stringify(ids),...args]));
 }
 const one=path.match(/^\/api\/students\/([^/]+)\/(overview|challan)$/);
 if(one&&one[2]==='overview'&&method==='GET'){
  staffOnly();const s=await pupil(one[1]),[bills,attendance,absent,results,waiting,photo,papers]=await Promise.all([challansOf(s.id),
   db.all("SELECT status,COUNT(*) AS n FROM attendance WHERE school_id=? AND student_id=? AND day LIKE ?||'-%' GROUP BY status",[school,s.id,current]),
   db.all("SELECT day,status FROM attendance WHERE school_id=? AND student_id=? AND status IN('Absent','Late','Leave') ORDER BY day DESC LIMIT 8",[school,s.id]),
   db.all('SELECT e.id,e.name,e.term,e.date,SUM(m.obtained) AS obtained,SUM(q.total) AS total FROM exams e JOIN exam_subjects q ON q.school_id=e.school_id AND q.exam_id=e.id JOIN marks_current m ON m.school_id=q.school_id AND m.subject_id=q.id AND m.student_id=? WHERE e.school_id=? AND e.published=1 GROUP BY e.id,e.name,e.term,e.date ORDER BY e.date DESC,e.id LIMIT 8',[s.id,school]),
   office?db.one("SELECT new_value FROM control_status WHERE school_id=? AND kind='student_concession' AND target_id=? AND status='pending'",[school,s.id]):null,
   db.one('SELECT image FROM student_photos WHERE school_id=? AND student_id=?',[school,s.id]),office?db.all(certificateSelect+' AND x.student_id=? ORDER BY x.created_at DESC',[school,s.id]):[]]);
  const {guardian,concession,monthly_fee,...safe}=s;
  return ok({student:office?s:safe,month:current,bills:bills.slice(0,24),owed:bills.reduce((n,b)=>n+b.balance,0),billed_now:bills.some(b=>b.month===current),attendance:Object.fromEntries(attendance.map(r=>[r.status,r.n])),absent,results,photo:photo?.image||null,certificates:papers.map(certificateRow),discount_waiting:waiting?waiting.new_value:null});
 }
 if(one&&one[2]==='challan'&&method==='POST'){
  officeOnly();const s=await pupil(one[1]);if(s.status!=='active')fail(409,'This student has left the school.');
  if(!s.monthly_fee)fail(409,'Set the monthly fee of '+s.grade+' '+s.section+' first.');
  if(await db.one("SELECT 1 FROM control_status WHERE school_id=? AND kind='student_concession' AND target_id=? AND status='pending'",[school,s.id]))fail(409,'A discount for this student is waiting for an answer. Make the challan after that, so the amount is right.');
  if(await db.one('SELECT 1 FROM challans WHERE school_id=? AND student_id=? AND month=?',[school,s.id,current]))return ok({created:0});
  // The same last date as the rest of the school, unless it has passed.
  const usual=await db.one('SELECT due_date FROM challans WHERE school_id=? AND month=? GROUP BY due_date ORDER BY COUNT(*) DESC LIMIT 1',[school,current]),end=new Date(Date.UTC(Number(current.slice(0,4)),Number(current.slice(5)),0)).toISOString().slice(0,10),week=new Date(Date.parse(today)+7*86400000).toISOString().slice(0,10);
  const due=usual&&usual.due_date>=today?usual.due_date:week<end?week:end,run=uuid();
  await db.batch([...billingBatch({school,month:current,due,cls:null,student:s.id,today,at:now(),run,actor:u.id}),audit('challans.generated',s.id)]);
  return ok({created:1,month:current,due_date:due},201);
 }

 if(path==='/api/cashbook'&&method==='GET'){
  officeOnly();const day=params.get('day')||today;if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||isNaN(Date.parse(day))||day>today)fail(400,'Choose today or an earlier date.');
  const from=day.slice(0,7)+'-01',to=day.slice(0,7)+'-31',[before,days,rows,counted]=await Promise.all([
   db.one('SELECT COALESCE(SUM(amount),0) AS n FROM finance_cash_book WHERE school_id=? AND posted_on<?',[school,day]),
   db.all('SELECT posted_on AS day,SUM(MAX(amount,0)) AS money_in,SUM(MAX(-amount,0)) AS money_out FROM finance_cash_book WHERE school_id=? AND posted_on BETWEEN ? AND ? GROUP BY posted_on ORDER BY posted_on DESC',[school,from,to]),
   db.all(`SELECT j.kind,j.document_no,j.description,j.created_at,CASE WHEN j.debit_account='cash' THEN j.amount ELSE -j.amount END AS amount,CASE WHEN j.debit_account='cash' THEN j.credit_account ELSE j.debit_account END AS other,COALESCE((SELECT m.name FROM finance_approval_requests r JOIN users m ON m.id=r.created_by WHERE r.school_id=j.school_id AND r.id=j.source_id AND r.kind='voucher'),x.name) AS who,
     (SELECT s.name||', '||k.grade||' '||k.section FROM payments p JOIN challans h ON h.school_id=p.school_id AND h.id=p.challan_id JOIN students s ON s.school_id=h.school_id AND s.id=h.student_id JOIN classes k ON k.school_id=h.school_id AND k.id=h.class_id WHERE p.school_id=j.school_id AND p.id=j.source_id) AS student,
     (SELECT b.party_name FROM finance_operations o JOIN finance_obligation_balances b ON b.school_id=o.school_id AND b.id=o.target_id WHERE o.school_id=j.school_id AND o.id=j.source_id AND o.kind='obligation_pay') AS party
    FROM finance_journal j LEFT JOIN users x ON x.school_id=j.school_id AND x.id=j.actor_id WHERE j.school_id=? AND j.posted_on=? AND (j.debit_account='cash' OR j.credit_account='cash') ORDER BY j.created_at DESC,j.event_id LIMIT 500`,[school,day]),
   db.one("SELECT counted,expected,difference,status FROM finance_cash_status WHERE school_id=? AND counted_on=? AND status<>'rejected'",[school,day])]);
  const text=r=>r.student?(r.amount>0?'Fee from ':'Fee returned to ')+r.student:r.party?(r.other==='salary-payable'?'Salary of ':'Paid to ')+r.party:/reversal/i.test(r.kind)?'Cancelled: '+r.description:r.description||r.kind;
  const sum=f=>rows.reduce((n,r)=>n+(f(r.amount)?Math.abs(r.amount):0),0),into=days.find(d=>d.day===day)?.money_in??sum(n=>n>0),out=days.find(d=>d.day===day)?.money_out??sum(n=>n<0);
  return ok({day,today,opening:before.n,money_in:into,money_out:out,closing:before.n+into-out,counted:counted||null,days,rows:rows.map(r=>({text:text(r),who:r.who||'',at:r.created_at,amount:r.amount,number:r.document_no}))});
 }

 // The staff register: one tap for each person, or everyone at once. A change keeps the earlier mark in the history.
 if(path==='/api/staff/register'&&method==='POST'){
  if(u.role!=='admin')fail(403,'Only the administrator marks staff attendance.');const b=await readBody(),day=b.day;
  if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)||isNaN(Date.parse(day))||day>today)fail(400,'Choose today or an earlier date.');
  if(!Array.isArray(b.entries)||!b.entries.length||b.entries.length>300||b.entries.some(e=>!e||typeof e.staff_id!=='string'||!['Present','Late','Absent'].includes(e.status))||new Set(b.entries.map(e=>e.staff_id)).size!==b.entries.length)fail(400,'Mark each person once as present, late or absent.');
  const marked=new Map((await db.all('SELECT id,staff_id,status FROM hr_attendance_current WHERE school_id=? AND day=?',[school,day])).map(r=>[r.staff_id,r])),change=b.entries.filter(e=>marked.get(e.staff_id)?.status!==e.status);if(!change.length)return ok({saved:0});
  for(let i=0;i<change.length;i+=40)await db.batch(change.slice(i,i+40).flatMap(e=>{const id=uuid();return [op('INSERT INTO hr_attendance_events(id,school_id,staff_id,day,status,prior_id,request_key,reason,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',id,school,e.staff_id,day,e.status,marked.get(e.staff_id)?.id??null,uuid(),'Marked in the staff register',u.id,now()),audit(marked.has(e.staff_id)?'hr.attendance_corrected':'hr.attendance_recorded',e.staff_id)]}));
  return ok({saved:change.length},201);
 }
 const person=path.match(/^\/api\/staff\/([^/]+)\/overview$/);
 if(person&&method==='GET'){
  officeOnly();const f=await db.one('SELECT f.id,f.staff_no,f.name,f.designation,f.department,f.joined_on,f.status,f.user_id,x.email,x.active AS login_active,x.role FROM staff_profiles f LEFT JOIN users x ON x.school_id=f.school_id AND x.id=f.user_id WHERE f.school_id=? AND f.id=?',[school,person[1]]);if(!f)fail(404,'Staff member not found.');
  const [history,days,leave,classes,advances,left]=await Promise.all([
   db.all("SELECT o.period AS month,o.amount AS net,o.balance,l.basic,l.absent_days,COALESCE(l.deduction,0)-COALESCE(l.advance,0) AS deduction,COALESCE(l.advance,0) AS advance,COALESCE(l.extra,0) AS extra,(SELECT MAX(p.posted_on) FROM finance_operations p WHERE p.school_id=o.school_id AND p.target_id=o.id AND p.kind='obligation_pay') AS paid_on FROM finance_obligation_balances o LEFT JOIN salary_lines l ON l.id=o.id WHERE o.school_id=? AND o.kind='salary_accrue' AND o.target_id=? ORDER BY o.period DESC LIMIT 12",[school,f.id]),
   db.all("SELECT day,status FROM hr_attendance_current WHERE school_id=? AND staff_id=? AND day LIKE ?||'-%' ORDER BY day DESC",[school,f.id,current]),
   db.all("SELECT start_on,end_on,category,status FROM hr_leave_status WHERE school_id=? AND staff_id=? ORDER BY start_on DESC LIMIT 5",[school,f.id]),
   f.user_id?db.all('SELECT c.grade,c.section FROM teacher_classes t JOIN classes c ON c.school_id=t.school_id AND c.id=t.class_id WHERE t.school_id=? AND t.user_id=? ORDER BY c.grade,c.section',[school,f.user_id]):[],
   db.all("SELECT a.amount,a.created_at,COALESCE(d.decision,'pending') AS status FROM staff_advances a LEFT JOIN finance_approval_decisions d ON d.school_id=a.school_id AND d.request_id=a.request_id WHERE a.school_id=? AND a.staff_id=? ORDER BY a.created_at DESC LIMIT 8",[school,f.id]),
   db.one('SELECT balance FROM staff_advance_balances WHERE school_id=? AND staff_id=?',[school,f.id])]);
  return ok({staff:f,month:current,history,days,leave,classes,advances,advance_left:left?.balance||0});
 }
 return null;
}
