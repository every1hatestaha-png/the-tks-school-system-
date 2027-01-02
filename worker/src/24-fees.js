// Fee types beyond tuition, approved fee plans, and challan generation from the current month to three months ahead.
const feeMonthAdd=(m,n)=>{const d=new Date(Date.UTC(Number(m.slice(0,4)),Number(m.slice(5))-1+n,1));return d.toISOString().slice(0,7)};
const FEE_MONTHS_AHEAD=3;
// Everything a student owes for one month, plus approved charges that missed an already issued challan.
// Parameters: month, admission cutoff, school, optional class.
const billingItems=(byClass,byStudent=false)=>`WITH x AS (SELECT ? AS month,? AS cutoff),pupils AS MATERIALIZED (
  SELECT s.id,s.school_id,s.class_id,s.admission_no,s.name,c.monthly_fee,MIN(s.concession,c.monthly_fee) AS concession,x.month FROM x JOIN students s ON s.school_id=? AND s.status='active' AND s.admitted<=x.cutoff
  JOIN classes c ON c.school_id=s.school_id AND c.id=s.class_id${byClass?' AND c.id=?':''}${byStudent?' AND s.id=?':''}
  WHERE NOT EXISTS(SELECT 1 FROM challans z WHERE z.school_id=s.school_id AND z.student_id=s.id AND z.month=x.month)
 ),plans AS MATERIALIZED (SELECT p.* FROM fee_plan_status p WHERE p.status='approved' AND p.school_id=(SELECT school_id FROM pupils LIMIT 1) AND p.from_month<=(SELECT month FROM x)
 ),slots AS (
  SELECT k.id AS student_id,k.class_id,k.month AS for_month,p.id AS plan_id,p.head_name,p.amount,p.audience,p.to_month,p.school_id FROM pupils k JOIN plans p
  UNION ALL
  SELECT k.id,z.class_id,z.month,p.id,p.head_name,p.amount,p.audience,p.to_month,p.school_id FROM pupils k JOIN plans p JOIN challans z ON z.school_id=k.school_id AND z.student_id=k.id AND z.month>=p.from_month AND z.month<k.month AND z.created_at<p.decided_at
 ),items AS MATERIALIZED (SELECT t.student_id,t.plan_id,t.for_month,t.head_name,t.amount FROM slots t WHERE (t.to_month IS NULL OR t.for_month<=t.to_month)
  AND (t.audience='school' OR EXISTS(SELECT 1 FROM fee_plan_targets g WHERE g.school_id=t.school_id AND g.plan_id=t.plan_id AND g.target_id=CASE t.audience WHEN 'classes' THEN t.class_id ELSE t.student_id END))
  AND NOT EXISTS(SELECT 1 FROM fee_plan_stop_status e WHERE e.school_id=t.school_id AND e.plan_id=t.plan_id AND e.status='approved' AND t.for_month>e.last_month AND (e.target_id IS NULL OR e.target_id IN(t.student_id,t.class_id)))
  AND NOT EXISTS(SELECT 1 FROM challan_lines l WHERE l.school_id=t.school_id AND l.student_id=t.student_id AND l.plan_id=t.plan_id AND l.for_month=t.for_month)
 ) `;
/** @param {{month:any,due?:any,today:any,strict:any,fail:any}} input */
function billingInput({month,due,today,strict,fail}){
 const current=today.slice(0,7),last=feeMonthAdd(current,FEE_MONTHS_AHEAD);
 if(due!==undefined&&!due.startsWith(month))fail(400,'Due date must be in billing month.');
 if(strict&&month<current)fail(400,'New challans cannot be created for a past month. Use an approved opening balance or adjustment.');
 if(strict&&month>last)fail(400,'Challans can be created up to '+FEE_MONTHS_AHEAD+' months ahead ('+last+').');
}
async function billingPreview({db,school,month,cls,today}){
 const args=[month,today,school,...(cls?[cls]:[])];
 const [sum,heads,issued,late]=await Promise.all([
  db.one(billingItems(!!cls)+'SELECT COUNT(*) students,COALESCE(SUM(monthly_fee),0) tuition,COALESCE(SUM(concession),0) concession FROM pupils',args),
  db.all(billingItems(!!cls)+'SELECT head_name AS name,for_month,COUNT(*) students,SUM(amount) amount FROM items GROUP BY head_name,for_month ORDER BY for_month DESC,head_name',args),
  db.one('SELECT COUNT(*) n FROM challans z JOIN students s ON s.school_id=z.school_id AND s.id=z.student_id WHERE z.school_id=? AND z.month=?'+(cls?' AND s.class_id=?':''),[school,month,...(cls?[cls]:[])]),
  db.one("SELECT COUNT(*) n FROM fee_plan_subjects WHERE school_id=? AND status='pending'",[school])]);
 const extra=heads.reduce((n,h)=>n+h.amount,0);
 return {month,students:sum.students,already_issued:issued.n,pending_plans:late.n,lines:[{name:'Monthly tuition',for_month:month,students:sum.students,amount:sum.tuition},...heads],concession:sum.concession,total:sum.tuition+extra-sum.concession};
}
// Challans, their lines and the closing check are one atomic batch.
function billingBatch({school,month,due,cls,student=null,today,at,run,actor}){
 const args=[month,today,school,...(cls?[cls]:[]),...(student?[student]:[])],mine='school_id=? AND id>=? AND id<?',range=[school,run+'-',run+'.'];
 return [
  {sql:billingItems(!!cls,!!student)+"INSERT INTO challans SELECT ?||'-'||k.id,k.school_id,k.id,k.class_id,'CH-'||?||'-'||k.admission_no,k.month,?,k.monthly_fee+COALESCE((SELECT SUM(i.amount) FROM items i WHERE i.student_id=k.id),0),k.concession,? FROM pupils k WHERE true ON CONFLICT(school_id,student_id,month) DO NOTHING",args:[...args,run,month.replace('-',''),due,at]},
  {sql:`INSERT INTO challan_lines SELECT z.school_id,z.id,1,z.student_id,'Monthly tuition',NULL,z.month,c.monthly_fee,z.concession FROM challans z JOIN classes c ON c.school_id=z.school_id AND c.id=z.class_id WHERE z.${mine.replaceAll(' id',' z.id')}`,args:range},
  // The new challans now exist, so list the same students again through them instead of "not yet billed".
  {sql:billingItems(false).replace("s.status='active' AND s.admitted<=x.cutoff","s.status='active' AND s.admitted<=x.cutoff AND EXISTS(SELECT 1 FROM challans n WHERE n.school_id=s.school_id AND n.student_id=s.id AND n.month=x.month AND n.id>=? AND n.id<?)").replace('WHERE NOT EXISTS(SELECT 1 FROM challans z WHERE z.school_id=s.school_id AND z.student_id=s.id AND z.month=x.month)','')+"INSERT INTO challan_lines SELECT ?,?||'-'||i.student_id,1+ROW_NUMBER() OVER(PARTITION BY i.student_id ORDER BY i.for_month DESC,i.head_name,i.plan_id),i.student_id,i.head_name,i.plan_id,i.for_month,i.amount,0 FROM items i",args:[month,today,school,run+'-',run+'.',school,run]},
  {sql:`INSERT INTO billing_runs SELECT ?,?,?,?,?,COUNT(*),COALESCE(SUM(gross-concession),0),?,? FROM challans WHERE ${mine}`,args:[run,school,month,due,cls||null,actor,at,...range]}
 ];
}
export async function feesApi({db,u,path,method,params,readBody,fail,uuid,now,strict=true}){
 const school=u.school_id,office=['admin','accountant'].includes(u.role),ok=(data,status=200)=>({data,status}),op=(sql,...args)=>({sql,args}),today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Karachi'}),current=today.slice(0,7);
 const month=(v,l='Month')=>{if(typeof v!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(v))fail(400,l+' must be YYYY-MM.');return v},audit=(event,id)=>op('INSERT INTO audit VALUES(?,?,?,?,?,?)',uuid(),school,u.id,event,id,now());
 if(path==='/api/challans/lines'&&method==='GET'){
  if(!office&&!['teacher','parent','student'].includes(u.role))fail(403,'Fee records are not available for your role.');
  const ids=(params.get('ids')||'').split(',').filter(Boolean);if(!ids.length||ids.length>100)fail(400,'Choose 1–100 challans.');
  return ok(await db.all('SELECT l.challan_id,l.name,l.for_month,l.amount,l.concession FROM challan_lines l WHERE l.school_id=? AND l.challan_id IN(SELECT value FROM json_each(?))'+(office?'':u.role==='teacher'?' AND EXISTS(SELECT 1 FROM students s JOIN teacher_classes tc ON tc.school_id=s.school_id AND tc.class_id=s.class_id WHERE s.school_id=l.school_id AND s.id=l.student_id AND tc.user_id=?)':' AND l.student_id=?')+' ORDER BY l.challan_id,l.line_no',[school,JSON.stringify(ids),...(office?[]:[u.role==='teacher'?u.id:u.student_id])]));
 }
 if(path!=='/api/challans/preview'&&path!=='/api/fees/plans'&&!path.startsWith('/api/fees/plans/'))return null;
 if(!office)fail(403,'Fee plans are restricted to the school office.');
 if(path==='/api/challans/preview'&&method==='GET'){
  const m=month(params.get('month')),cls=params.get('class_id')||'';billingInput({month:m,today,strict,fail});
  if(cls&&!await db.one('SELECT 1 FROM classes WHERE school_id=? AND id=?',[school,cls]))fail(404,'Section not found.');
  return ok(await billingPreview({db,school,month:m,cls,today}));
 }
 if(path==='/api/fees/plans'&&method==='GET'){
  const plans=await db.all(`SELECT p.id,p.head_name,p.audience,p.amount,p.from_month,p.to_month,p.reason,p.status,p.created_at,p.created_by,m.name AS maker_name,d.name AS checker_name,
   (SELECT COUNT(*) FROM fee_plan_targets t WHERE t.school_id=p.school_id AND t.plan_id=p.id) AS targets,
   (SELECT group_concat(label,', ') FROM (SELECT CASE p.audience WHEN 'classes' THEN (SELECT c.grade||' '||c.section FROM classes c WHERE c.school_id=t.school_id AND c.id=t.target_id) ELSE (SELECT s.name FROM students s WHERE s.school_id=t.school_id AND s.id=t.target_id) END AS label FROM fee_plan_targets t WHERE t.school_id=p.school_id AND t.plan_id=p.id ORDER BY label LIMIT 6)) AS sample,
   (SELECT COALESCE(SUM(l.amount),0) FROM challan_lines l WHERE l.school_id=p.school_id AND l.plan_id=p.id) AS billed
   FROM fee_plan_status p JOIN users m ON m.id=p.created_by LEFT JOIN users d ON d.id=p.decided_by WHERE p.school_id=? ORDER BY p.status<>'pending',p.created_at DESC,p.id LIMIT 300`,[school]);
  const stops=await db.all(`SELECT e.id,e.plan_id,e.target_id,e.last_month,e.reason,e.status,e.created_by,m.name AS maker_name,COALESCE((SELECT s.name||' · '||s.admission_no FROM students s WHERE s.school_id=e.school_id AND s.id=e.target_id),(SELECT c.grade||' '||c.section FROM classes c WHERE c.school_id=e.school_id AND c.id=e.target_id),'Everyone') AS target_label FROM fee_plan_stop_status e JOIN users m ON m.id=e.created_by WHERE e.school_id=? ORDER BY e.created_at DESC,e.id LIMIT 1000`,[school]);
  const act=x=>({can_decide:x.status==='pending'&&moneyAdmin(u)&&(x.created_by!==u.id||soleAdmin(u)),can_withdraw:x.status==='pending'&&x.created_by===u.id});
  return ok({heads:(await db.all('SELECT name FROM fee_heads WHERE school_id=? ORDER BY name',[school])).map(h=>h.name),current,plans:plans.map(p=>({...p,...act(p),stops:stops.filter(e=>e.plan_id===p.id).map(e=>({...e,...act(e)}))}))});
 }
 if(path==='/api/fees/plans'&&method==='POST'){
  const b=await readBody(),name=typeof b.head==='string'?b.head.trim().replace(/\s+/g,' '):'',reason=controlReason(b.reason,fail),from=month(b.from_month,'First month'),to=b.to_month==null||b.to_month===''?null:month(b.to_month,'Last month');
  if(name.length<2||name.length>60||['tuition','monthly tuition'].includes(name.toLowerCase()))fail(400,'Give the fee a name of 2–60 characters. Tuition is set on the class.');
  if(!['school','classes','students'].includes(b.audience))fail(400,'Choose the whole school, classes or students.');
  if(!Number.isInteger(b.amount)||b.amount<1||b.amount>10000000)fail(400,'Enter a whole PKR amount from 1 to 10,000,000.');
  if(from<current||from>feeMonthAdd(current,12))fail(400,'The first month must be this month or within the next 12 months.');if(to&&to<from)fail(400,'The last month cannot be before the first month.');
  const targets=b.audience==='school'?[]:b.targets;
  if(b.audience!=='school'){if(!Array.isArray(targets)||!targets.length||targets.length>500||targets.some(x=>typeof x!=='string')||new Set(targets).size!==targets.length)fail(400,'Choose 1–500 different '+b.audience+'.');
   const n=await db.one('SELECT COUNT(*) n FROM '+b.audience+' WHERE school_id=? AND id IN(SELECT value FROM json_each(?))'+(b.audience==='students'?" AND status='active'":''),[school,JSON.stringify(targets)]);if(n.n!==targets.length)fail(404,'A selected record was not found or is inactive.')}
  const head=await db.one('SELECT id FROM fee_heads WHERE school_id=? AND lower(name)=lower(?)',[school,name]),hid=head?.id||uuid(),id=uuid();
  await db.batch([...(head?[]:[op('INSERT INTO fee_heads VALUES(?,?,?,?,?)',hid,school,name,u.id,now())]),op('INSERT INTO fee_plans VALUES(?,?,?,?,?,?,?,?,?,?)',id,school,hid,b.audience,b.amount,from,to,reason,u.id,now()),
   ...(targets.length?[op('INSERT INTO fee_plan_targets SELECT ?,?,value FROM json_each(?)',school,id,JSON.stringify(targets))]:[]),audit('fee_plan.requested',id)]);
  return ok({id,pending_approval:true},201);
 }
 const stop=path.match(/^\/api\/fees\/plans\/([^/]+)\/stop$/);
 if(stop&&method==='POST'){
  const b=await readBody(),reason=controlReason(b.reason,fail),last=month(b.last_month,'Last billed month'),p=await db.one('SELECT * FROM fee_plan_status WHERE school_id=? AND id=?',[school,stop[1]]);
  if(!p)fail(404,'Fee plan not found.');if(p.status!=='approved')fail(409,'Only an approved fee plan can be ended.');
  if(last<feeMonthAdd(current,-1))fail(400,'Choose last month or later. Issued challans are corrected with a credit note.');
  const target=b.target_id||null;if(target&&!await db.one('SELECT 1 FROM students WHERE school_id=? AND id=? UNION ALL SELECT 1 FROM classes WHERE school_id=? AND id=?',[school,target,school,target]))fail(404,'Student or section not found.');
  if(await db.one("SELECT 1 FROM fee_plan_stop_status WHERE school_id=? AND plan_id=? AND status='pending' AND target_id IS ?",[school,p.id,target]))fail(409,'A change to this record is already waiting for approval.');
  const id=uuid();await db.batch([op('INSERT INTO fee_plan_stops VALUES(?,?,?,?,?,?,?,?)',id,school,p.id,target,last,reason,u.id,now()),audit('fee_plan.end_requested',p.id)]);return ok({id,pending_approval:true},201);
 }
 const decide=path.match(/^\/api\/fees\/plans\/([^/]+)\/decision$/);
 if(decide&&method==='POST'){
  const b=await readBody(),reason=controlReason(b.reason,fail);if(!['approved','rejected','withdrawn'].includes(b.decision))fail(400,'Approve, reject or withdraw the request.');
  const s=await db.one('SELECT * FROM fee_plan_subjects WHERE school_id=? AND id=?',[school,decide[1]]);if(!s)fail(404,'Approval request not found.');if(s.status!=='pending')fail(409,'This request already has a final decision.');
  if(b.decision==='withdrawn'?s.created_by!==u.id:!moneyAdmin(u)||s.created_by===u.id&&!soleAdmin(u))fail(403,'A different administrator must review this fee change.');
  await db.batch([op('INSERT INTO fee_plan_decisions VALUES(?,?,?,?,?,?)',s.id,school,b.decision,reason,u.id,now()),audit(s.kind==='plan'?'fee_plan.'+b.decision:'fee_plan.end_'+b.decision,s.plan_id)]);
  return ok({status:b.decision},201);
 }
 fail(404,'Fee route not found.');
}
