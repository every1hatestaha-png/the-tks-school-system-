import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb, transact } from './db.mjs';
import { academicApi } from './academics.mjs';
import { adminApi, rosterCTE, rosterScope } from './admin.mjs';
import { batchAdminApi } from './batch-admin.mjs';
import { accountsAdminApi } from './accounts-admin.mjs';
import { checkPassword, hashPassword, hashToken, makeToken, tokenFromHeaders, cookie, sessionUser, sameOrigin } from './security.mjs';

class Failure extends Error{constructor(status,message){super(message);this.status=status}}
const fail=(status,msg)=>{throw new Failure(status,msg)};
const now=()=>new Date().toISOString(), day=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Karachi'}), uuid=()=>randomUUID(), maxBody=512*1024;
const txt=(x,label,max=120)=>{if(typeof x!=='string'||!x.trim()||x.length>max)fail(400,label+' is required (max '+max+' characters).');return x.trim()};
const opt=(x,label,max=120)=>x==null||x===''?'':txt(x,label,max);
const int=(x,label,min=0,max=100000000)=>{if(!Number.isInteger(x)||x<min||x>max)fail(400,label+' must be an integer between '+min+' and '+max+'.');return x};
const isoDate=(x,label)=>{if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x)||Number.isNaN(Date.parse(x))||new Date(x).toISOString().slice(0,10)!==x)fail(400,label+' must be a valid date.');return x};
const isoMonth=x=>{if(typeof x!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(x))fail(400,'Billing month must be YYYY-MM.');return x};
const hasRole=(u,...roles)=>roles.includes(u.role);
const requireRole=(u,...roles)=>{if(!hasRole(u,...roles))fail(403,'This action is unavailable for your role.')};
const family=u=>hasRole(u,'student','parent');
function scope(u,alias='s'){
 if(hasRole(u,'teacher'))return {sql:' AND EXISTS (SELECT 1 FROM teacher_classes tc WHERE tc.school_id='+alias+'.school_id AND tc.class_id='+alias+'.class_id AND tc.user_id=?)',args:[u.id]};
 if(family(u))return {sql:' AND '+alias+'.id=?',args:[u.student_id]};
 return {sql:'',args:[]}
}
function classScope(u,c='c'){if(u.role==='teacher')return {sql:' AND EXISTS(SELECT 1 FROM teacher_classes t WHERE t.school_id='+c+'.school_id AND t.class_id='+c+'.id AND t.user_id=?)',args:[u.id]};if(family(u))return {sql:' AND EXISTS(SELECT 1 FROM students st WHERE st.school_id='+c+'.school_id AND st.class_id='+c+'.id AND st.id=?)',args:[u.student_id]};return {sql:'',args:[]}}
function student(db,u,id){const q=scope(u);const s=db.prepare('SELECT s.* FROM students s WHERE s.school_id=? AND s.id=?'+q.sql).get(u.school_id,id,...q.args);if(!s)fail(404,'Student not found.');return s}
function klass(db,u,id){const q=classScope(u);const c=db.prepare('SELECT c.* FROM classes c WHERE c.school_id=? AND c.id=?'+q.sql).get(u.school_id,id,...q.args);if(!c)fail(404,'Class section not found.');return c}
function auditRow(db,u,event,id){db.prepare('INSERT INTO audit (id,school_id,actor_id,event,entity_id,created_at) VALUES(?,?,?,?,?,?)').run(uuid(),u.school_id,u.id,event,id,now())}
function getChallans(db,u,month=null,cls=null,id=null,through=null,studentId=null){
 requireRole(u,'admin','accountant','student','parent');const q=scope(u),a=[u.school_id,...q.args];let where=' WHERE ch.school_id=?'+q.sql;
 if(month){where+=' AND ch.month=?';a.push(month)}if(cls){where+=' AND ch.class_id=?';a.push(cls)}if(id){where+=' AND ch.id=?';a.push(id)}if(through){where+=' AND ch.month<=?';a.push(through)}if(studentId){where+=' AND ch.student_id=?';a.push(studentId)}
 return db.prepare('SELECT ch.*,COALESCE((SELECT br.from_session FROM admin_batch_runs br WHERE br.school_id=ch.school_id AND br.kind=\'rollover\' AND br.created_at>ch.created_at ORDER BY br.created_at LIMIT 1),(SELECT sc.session FROM schools sc WHERE sc.id=ch.school_id)) AS academic_session,s.name AS student_name,s.admission_no,c.grade,c.section,(ch.gross-ch.concession) AS total,COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.school_id=ch.school_id AND p.challan_id=ch.id),0) AS paid FROM challans ch JOIN students s ON s.school_id=ch.school_id AND s.id=ch.student_id JOIN classes c ON c.school_id=ch.school_id AND c.id=ch.class_id'+where+' ORDER BY ch.month DESC,c.grade,c.section,s.name').all(...a).map(c=>({...c,balance:c.total-c.paid,status:c.paid===c.total?'Paid':c.paid>0?'Partial':c.due_date<day()?'Overdue':'Unpaid'}));
}
function getExams(db,u){requireRole(u,'admin','teacher','student','parent');const q=family(u)?{sql:' AND EXISTS(SELECT 1 FROM exam_subjects es JOIN marks m ON m.school_id=es.school_id AND m.subject_id=es.id WHERE es.school_id=e.school_id AND es.exam_id=e.id AND m.student_id=?)',args:[u.student_id]}:classScope(u);return db.prepare('SELECT e.*,COALESCE((SELECT br.from_session FROM admin_batch_runs br WHERE br.school_id=e.school_id AND br.kind=\'rollover\' AND br.effective_on>e.date ORDER BY br.effective_on LIMIT 1),(SELECT sc.session FROM schools sc WHERE sc.id=e.school_id)) AS academic_session,c.grade,c.section FROM exams e JOIN classes c ON c.school_id=e.school_id AND c.id=e.class_id WHERE e.school_id=?'+q.sql+(family(u)?' AND e.published=1':'')+' ORDER BY e.date DESC').all(u.school_id,...q.args)}
function getExam(db,u,id){const e=getExams(db,u).find(e=>e.id===id);if(!e)fail(404,'Exam not found.');return e}
function getExamDetail(db,u,id){
 const e=getExam(db,u,id),subjects=db.prepare('SELECT id,name,total FROM exam_subjects WHERE school_id=? AND exam_id=? ORDER BY name').all(u.school_id,id);
 const familyFilter=family(u)?' AND s.id=?':'',familyArgs=family(u)?[u.student_id]:[];
 const students=e.published?db.prepare("SELECT s.id,s.name,s.admission_no,COALESCE((SELECT l.from_roll FROM student_lifecycle_events l WHERE l.school_id=s.school_id AND l.student_id=s.id AND l.effective_on>e.date ORDER BY l.effective_on LIMIT 1),s.roll) AS roll FROM students s JOIN exams e ON e.school_id=s.school_id AND e.id=? WHERE s.school_id=? AND EXISTS(SELECT 1 FROM marks m JOIN exam_subjects es ON es.school_id=m.school_id AND es.id=m.subject_id WHERE m.school_id=s.school_id AND m.student_id=s.id AND es.exam_id=e.id)"+familyFilter+' ORDER BY roll').all(e.id,u.school_id,...familyArgs):db.prepare(rosterCTE+"SELECT s.id,s.name,s.admission_no,s.roll FROM roster s WHERE s.class_id=? AND s.status='active' ORDER BY s.roll").all(e.date,u.school_id,e.date,e.class_id);
 let marks=db.prepare('SELECT m.student_id,m.subject_id,m.obtained FROM marks m JOIN exam_subjects es ON es.id=m.subject_id AND es.school_id=m.school_id WHERE m.school_id=? AND es.exam_id=?').all(u.school_id,id).filter(m=>students.some(s=>s.id===m.student_id));
 return {exam:e,subjects,students,marks};
}
function json(res,status,data,extra={}){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra});res.end(JSON.stringify(data))}
async function readBody(req){if(!req.headers['content-type']?.toLowerCase().startsWith('application/json'))fail(415,'JSON content required.');let size=0,buf=[];for await(const b of req){size+=b.length;if(size>maxBody)fail(413,'Request too large.');buf.push(b)}try{const value=JSON.parse(Buffer.concat(buf).toString('utf8'));if(!value||typeof value!=='object'||Array.isArray(value))throw Error();return value}catch{fail(400,'Invalid JSON object.')}} 
const allowedStatic=new Map([['/',['index.html','text/html; charset=utf-8']],['/style.css',['style.css','text/css; charset=utf-8']],['/app.js',['app.js','text/javascript; charset=utf-8']]]);
export function createServer({db=openDb(),secureCookie=process.env.SECURE_COOKIE==='true'}={}){
 const attempts=new Map(),dummy=hashPassword('unused-missing-account-password');
 const server=http.createServer(async(req,res)=>{
  try{
   const url=new URL(req.url,'http://localhost'),path=url.pathname,method=req.method;
   res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
   if(method==='GET'&&allowedStatic.has(path)){const [f,type]=allowedStatic.get(path);res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});return res.end(readFileSync(new URL('../public/'+f,import.meta.url)))}
   if(path==='/health'&&method==='GET')return json(res,200,{ok:true});
   if(!path.startsWith('/api/'))fail(404,'Not found.');
   if(method!=='GET'&&!sameOrigin(req))fail(403,'Cross-origin request rejected.');
   if(path==='/api/login'&&method==='POST'){
     const body=await readBody(req),email=txt(body.email,'Email',200).toLowerCase(),password=body.password,key=req.socket.remoteAddress||'unknown',t=Date.now();
     if(attempts.size>1000)for(const [k,v] of attempts)if(v.until<t)attempts.delete(k);
     if(typeof password!=='string'||password.length<1||password.length>128)fail(400,'Invalid password.');
     const a=attempts.get(key)||{count:0,until:t+60000};if(a.until<=t){a.count=0;a.until=t+60000}if(a.count>=12)fail(429,'Too many attempts. Try again later.');a.count++;attempts.set(key,a);
     const u=db.prepare('SELECT * FROM users WHERE email=? AND active=1').get(email);const valid=checkPassword(password,u?.password_hash||dummy);if(!u||!valid)fail(401,'Invalid email or password.');
     attempts.delete(key);const raw=makeToken();db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(t);db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hashToken(raw),u.id,t+28800000);
     return json(res,200,{name:u.name,role:u.role},{'Set-Cookie':cookie(raw,secureCookie)});
   }
   const u=sessionUser(db,req);if(!u)fail(401,'Sign in to continue.');
   if(path==='/api/logout'&&method==='POST'){db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hashToken(tokenFromHeaders(req)));return json(res,200,{ok:true},{'Set-Cookie':cookie('',secureCookie,0)})}
   const onboarding=db.prepare('SELECT requires_change FROM account_onboarding WHERE school_id=? AND user_id=?').get(u.school_id,u.id);
   if(path==='/api/me'&&method==='GET'){let school=db.prepare('SELECT id,name,campus,session,demo FROM schools WHERE id=?').get(u.school_id);return json(res,200,{user:{...u,must_change_password:!!onboarding?.requires_change},school})}
   if(path==='/api/account/change-password'&&method==='POST'){
    const b=await readBody(req),old=db.prepare('SELECT password_hash FROM users WHERE school_id=? AND id=?').get(u.school_id,u.id);
    if(typeof b.current_password!=='string'||b.current_password.length>128||!checkPassword(b.current_password,old.password_hash))fail(400,'Current password is incorrect.');
    if(typeof b.new_password!=='string'||b.new_password.length<14||b.new_password.length>128||b.new_password===b.current_password)fail(400,'Use a different password of 14–128 characters.');
    const hash=hashPassword(b.new_password);
    transact(db,()=>{const result=db.prepare('UPDATE users SET password_hash=? WHERE school_id=? AND id=? AND password_hash=?').run(hash,u.school_id,u.id,old.password_hash);if(!result.changes)fail(409,'Password changed. Sign in again.');db.prepare('INSERT INTO account_onboarding VALUES(?,?,0) ON CONFLICT(school_id,user_id) DO UPDATE SET requires_change=0').run(u.school_id,u.id);db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').run(u.id,hashToken(tokenFromHeaders(req)));auditRow(db,u,'account.password_changed',u.id)});
    return json(res,200,{ok:true});
   }
   if(onboarding?.requires_change)fail(403,'Change your temporary password before continuing.');
   const batch=await batchAdminApi({db:{all:(sql,args)=>db.prepare(sql).all(...args),one:(sql,args)=>db.prepare(sql).get(...args),batch:ops=>transact(db,()=>ops.map(x=>({changes:Number(db.prepare(x.sql).run(...x.args).changes)})))},u,path,method,params:url.searchParams,readBody:()=>readBody(req),fail,uuid,now});
   if(batch)return json(res,batch.status,batch.data);
   const account=await accountsAdminApi({db:{all:(sql,args)=>db.prepare(sql).all(...args),one:(sql,args)=>db.prepare(sql).get(...args),batch:ops=>transact(db,()=>ops.map(x=>({changes:Number(db.prepare(x.sql).run(...x.args).changes)})))},u,path,method,params:url.searchParams,readBody:()=>readBody(req),fail,uuid,now,credentials:{generate:makeToken,hash:hashPassword}});
   if(account)return json(res,account.status,account.data);
   const administrative=await adminApi({db:{all:(sql,args)=>db.prepare(sql).all(...args),one:(sql,args)=>db.prepare(sql).get(...args),batch:ops=>transact(db,()=>ops.map(x=>({changes:Number(db.prepare(x.sql).run(...x.args).changes)})))},u,path,method,params:url.searchParams,readBody:()=>readBody(req),fail,uuid,now});
   if(administrative)return json(res,administrative.status,administrative.data);
   const academic=await academicApi({db:{all:(sql,args)=>db.prepare(sql).all(...args),one:(sql,args)=>db.prepare(sql).get(...args),batch:ops=>transact(db,()=>ops.map(x=>({changes:Number(db.prepare(x.sql).run(...x.args).changes)})))},u,path,method,params:url.searchParams,readBody:()=>readBody(req),fail,uuid,now});
   if(academic)return json(res,academic.status,academic.data);
   if(path==='/api/classes'&&method==='GET'){const q=classScope(u);return json(res,200,db.prepare('SELECT c.*,(SELECT COUNT(*) FROM students s WHERE s.school_id=c.school_id AND s.class_id=c.id AND s.status=\'active\') AS students FROM classes c WHERE c.school_id=?'+q.sql+' ORDER BY c.grade,c.section').all(u.school_id,...q.args))}
   if(path==='/api/classes'&&method==='POST'){requireRole(u,'admin');const b=await readBody(req),id=uuid();const data=[id,u.school_id,txt(b.grade,'Grade',40),txt(b.section,'Section',20),txt(b.room,'Room',50),int(b.capacity,'Capacity',1,500),int(b.monthly_fee,'Monthly fee')];transact(db,()=>{db.prepare('INSERT INTO classes VALUES(?,?,?,?,?,?,?)').run(...data);auditRow(db,u,'class.created',id)});return json(res,201,{id})}
   const classEdit=path.match(/^\/api\/classes\/([^/]+)$/);
   if(classEdit&&method==='PATCH'){
    requireRole(u,'admin');const b=await readBody(req),c=klass(db,u,classEdit[1]),fee=int(b.monthly_fee,'Monthly tuition'),room=txt(b.room,'Room',50),capacity=int(b.capacity,'Capacity',1,500);
    transact(db,()=>{const stats=db.prepare("SELECT COUNT(CASE WHEN status='active' THEN 1 END) AS n, COALESCE(MAX(CASE WHEN status='active' THEN concession ELSE 0 END),0) AS max_concession FROM students WHERE school_id=? AND class_id=?").get(u.school_id,c.id);
     if(capacity<stats.n)fail(409,'Capacity cannot be less than active enrollment.');if(fee<stats.max_concession)fail(409,'Update affected student concessions before reducing tuition.');
     db.prepare('UPDATE classes SET monthly_fee=?,room=?,capacity=? WHERE school_id=? AND id=?').run(fee,room,capacity,u.school_id,c.id);auditRow(db,u,'class.settings_updated',c.id);
    });return json(res,200,{ok:true});
   }
   if(path==='/api/students'&&method==='GET'){const q=scope(u),cls=url.searchParams.get('class_id'),a=[u.school_id,...q.args];let sql='SELECT s.id,s.class_id,s.admission_no,s.name,s.guardian,s.roll,s.status,s.admitted,s.concession,c.grade,c.section FROM students s JOIN classes c ON c.id=s.class_id AND c.school_id=s.school_id WHERE s.school_id=?'+q.sql;if(cls){sql+=' AND s.class_id=?';a.push(cls)}sql+=' ORDER BY c.grade,c.section,s.roll';let rows=db.prepare(sql).all(...a);if(u.role==='teacher')rows=rows.map(({concession,guardian,...x})=>x);return json(res,200,rows)}
   const studentEdit=path.match(/^\/api\/students\/([^/]+)$/);
   if(studentEdit&&method==='PATCH'){
    requireRole(u,'admin');const b=await readBody(req),st=student(db,u,studentEdit[1]),c=klass(db,u,st.class_id);
    const name=txt(b.name,'Student name'),guardian=txt(b.guardian,'Guardian'),roll=txt(b.roll,'Roll',20),concession=int(b.concession,'Concession',0,c.monthly_fee);
    transact(db,()=>{const result=db.prepare('UPDATE students SET name=?,guardian=?,roll=?,concession=? WHERE school_id=? AND id=? AND class_id=? AND status=? AND ?<=(SELECT monthly_fee FROM classes WHERE school_id=? AND id=students.class_id)').run(name,guardian,roll,concession,u.school_id,st.id,st.class_id,st.status,concession,u.school_id);if(!result.changes)fail(409,'Enrollment or tuition changed. Reload the profile.');auditRow(db,u,'student.profile_updated',st.id)});return json(res,200,{ok:true});
   }
   if(path==='/api/challans'&&method==='GET'){const m=url.searchParams.get('month');return json(res,200,getChallans(db,u,m?isoMonth(m):null,url.searchParams.get('class_id'),null,null,url.searchParams.get('student_id')))}
   if(path==='/api/fees/arrears'&&method==='GET'){
    requireRole(u,'admin','accountant');const through=isoMonth(url.searchParams.get('through')),cls=url.searchParams.get('class_id');
    return json(res,200,getChallans(db,u,null,cls,null,through).filter(c=>c.balance>0));
   }
   if(path==='/api/fees/collections'&&method==='GET'){
    requireRole(u,'admin','accountant');const m=isoMonth(url.searchParams.get('month')),cls=url.searchParams.get('class_id');
    const sql="SELECT p.id,p.receipt_no,p.amount,p.paid_on,p.method,p.reference,p.challan_id,ch.number,ch.month,COALESCE((SELECT br.from_session FROM admin_batch_runs br WHERE br.school_id=ch.school_id AND br.kind='rollover' AND br.created_at>ch.created_at ORDER BY br.created_at LIMIT 1),(SELECT sc.session FROM schools sc WHERE sc.id=ch.school_id)) AS academic_session,s.name AS student_name,s.admission_no,c.grade,c.section,COALESCE(u.name,'') AS collected_by FROM payments p JOIN challans ch ON ch.school_id=p.school_id AND ch.id=p.challan_id JOIN students s ON s.school_id=ch.school_id AND s.id=ch.student_id JOIN classes c ON c.school_id=ch.school_id AND c.id=ch.class_id JOIN users u ON u.school_id=p.school_id AND u.id=p.collected_by WHERE p.school_id=? AND p.paid_on>=? AND p.paid_on<=?"+(cls?' AND ch.class_id=?':'')+' ORDER BY p.paid_on DESC,p.created_at DESC,p.id';
    return json(res,200,db.prepare(sql).all(u.school_id,m+'-01',m+'-31',...(cls?[cls]:[])));
   }
   if(path==='/api/challans/generate'&&method==='POST'){requireRole(u,'admin','accountant');const b=await readBody(req),m=isoMonth(b.month),due=isoDate(b.due_date,'Due date');if(!due.startsWith(m))fail(400,'Due date must be in the billing month.');const c=b.class_id?klass(db,u,txt(b.class_id,'Class')):null;let q='SELECT s.*,c.monthly_fee FROM students s JOIN classes c ON c.id=s.class_id AND c.school_id=s.school_id WHERE s.school_id=? AND s.status=\'active\'',args=[u.school_id];if(c){q+=' AND s.class_id=?';args.push(c.id)}const list=db.prepare(q).all(...args);let count=0;transact(db,()=>{const insert=db.prepare('INSERT INTO challans VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(school_id,student_id,month) DO NOTHING');for(const s of list){const r=insert.run(uuid(),u.school_id,s.id,s.class_id,'CH-'+m.replace('-','')+'-'+s.admission_no,m,due,s.monthly_fee,Math.min(s.concession,s.monthly_fee),now());count+=Number(r.changes)}auditRow(db,u,'challans.generated',m)});return json(res,201,{created:count,skipped:list.length-count})}
   const paymentMatch=path.match(/^\/api\/challans\/([^/]+)\/payments$/);
   if(paymentMatch&&method==='GET'){const id=paymentMatch[1],ch=getChallans(db,u,null,null,id)[0];if(!ch)fail(404,'Challan not found.');return json(res,200,{challan:ch,payments:db.prepare('SELECT id,receipt_no,amount,paid_on,method,reference FROM payments WHERE school_id=? AND challan_id=? ORDER BY created_at').all(u.school_id,id)})}
   if(paymentMatch&&method==='POST'){
    requireRole(u,'admin','accountant');const b=await readBody(req),id=paymentMatch[1],amount=int(b.amount,'Payment',1),paidOn=isoDate(b.paid_on,'Payment date'),methodName=txt(b.method,'Payment method',30),reference=opt(b.reference,'Reference');
    if(!['Cash','Bank transfer','Cheque','Other'].includes(methodName))fail(400,'Invalid payment method.');
    if(b.request_id!=null&&(typeof b.request_id!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(b.request_id)))fail(400,'Invalid payment request ID.');
    const key=b.request_id?'request:'+u.school_id+':'+b.request_id:uuid();let receipt='RC-'+uuid().slice(0,12).toUpperCase(),replayed=false;
    transact(db,()=>{const c=getChallans(db,u,null,null,id)[0];if(!c)fail(404,'Challan not found.');
     const existing=db.prepare('SELECT * FROM payments WHERE school_id=? AND id=?').get(u.school_id,key);
     if(existing){if(existing.challan_id!==id||existing.amount!==amount||existing.paid_on!==paidOn||existing.method!==methodName||existing.reference!==reference)fail(409,'Payment request was already used for different details.');receipt=existing.receipt_no;replayed=true;return;}
     if(amount>c.balance)fail(409,'Payment exceeds the remaining balance.');
     db.prepare('INSERT INTO payments VALUES(?,?,?,?,?,?,?,?,?,?)').run(key,u.school_id,id,receipt,amount,paidOn,methodName,reference,u.id,now());auditRow(db,u,'fee.payment_recorded',id)
    });return json(res,replayed?200:201,{receipt,replayed});
   }
   if(path==='/api/exams'&&method==='GET')return json(res,200,getExams(db,u));
   if(path==='/api/exams'&&method==='POST'){requireRole(u,'admin','teacher');const b=await readBody(req),c=klass(db,u,txt(b.class_id,'Class')),id=uuid();if(!Array.isArray(b.subjects)||b.subjects.length<1||b.subjects.length>20)fail(400,'Provide 1–20 subjects.');transact(db,()=>{db.prepare('INSERT INTO exams VALUES(?,?,?,?,?,?,0)').run(id,u.school_id,c.id,txt(b.name,'Exam name'),txt(b.term,'Term'),isoDate(b.date,'Exam date'));for(const s of b.subjects)db.prepare('INSERT INTO exam_subjects VALUES(?,?,?,?,?)').run(uuid(),u.school_id,id,txt(s.name,'Subject name',60),int(s.total,'Total marks',1,1000));auditRow(db,u,'exam.created',id)});return json(res,201,{id})}
   const examMatch=path.match(/^\/api\/exams\/([^/]+)(?:\/(marks|publish))?$/);
   if(examMatch&&method==='GET'&&!examMatch[2])return json(res,200,getExamDetail(db,u,examMatch[1]));
   if(examMatch&&method==='POST'&&examMatch[2]==='marks'){requireRole(u,'admin','teacher');const e=getExam(db,u,examMatch[1]),b=await readBody(req);if(e.published)fail(409,'Published marks are locked.');if(!Array.isArray(b.entries)||!b.entries.length||b.entries.length>5000)fail(400,'Provide marks entries.');const detail=getExamDetail(db,u,e.id);transact(db,()=>{for(const x of b.entries){const sub=detail.subjects.find(q=>q.id===x.subject_id);if(!sub||!detail.students.some(s=>s.id===x.student_id))fail(400,'Invalid subject or student for this examination.');db.prepare('INSERT INTO marks VALUES(?,?,?,?) ON CONFLICT(school_id,subject_id,student_id) DO UPDATE SET obtained=excluded.obtained').run(u.school_id,sub.id,x.student_id,int(x.obtained,'Marks',0,sub.total))}auditRow(db,u,'exam.marks_saved',e.id)});return json(res,200,{count:b.entries.length})}
   if(examMatch&&method==='POST'&&examMatch[2]==='publish'){requireRole(u,'admin','teacher');const detail=getExamDetail(db,u,examMatch[1]);if(detail.exam.published)fail(409,'Exam already published.');if(!detail.students.length||detail.marks.length!==detail.students.length*detail.subjects.length)fail(409,'Complete marks for all students before publishing.');transact(db,()=>{db.prepare('UPDATE exams SET published=1 WHERE school_id=? AND id=?').run(u.school_id,detail.exam.id);auditRow(db,u,'exam.published',detail.exam.id)});return json(res,200,{ok:true})}
   if(path==='/api/dashboard'&&method==='GET'){const date=isoDate(url.searchParams.get('date')||day(),'Date'),q=rosterScope(u),students=db.prepare(rosterCTE+"SELECT COUNT(*) AS n FROM roster s WHERE s.status='active'"+q.sql).get(date,u.school_id,date,...q.args).n,att=db.prepare(rosterCTE+"SELECT a.status,COUNT(*) AS n FROM roster s JOIN attendance a ON s.school_id=a.school_id AND s.id=a.student_id AND a.day=? WHERE s.status='active'"+q.sql+' GROUP BY a.status').all(date,u.school_id,date,date,...q.args);const m=url.searchParams.get('month')||date.slice(0,7);let fees=null;if(u.role!=='teacher'){const c=getChallans(db,u,isoMonth(m));fees={billed:c.reduce((n,x)=>n+x.total,0),paid:c.reduce((n,x)=>n+x.paid,0),outstanding:c.reduce((n,x)=>n+x.balance,0),count:c.length}}return json(res,200,{students,attendance:att,fees,date,month:m})}
   if(path==='/api/audit'&&method==='GET'){requireRole(u,'admin');return json(res,200,db.prepare('SELECT a.event,a.entity_id,a.created_at,u.name AS actor FROM audit a JOIN users u ON u.id=a.actor_id WHERE a.school_id=? ORDER BY a.created_at DESC LIMIT 100').all(u.school_id))}
   fail(404,'API route not found.');
  }catch(e){if(e instanceof Failure)return json(res,e.status,{error:e.message});if(e.code?.startsWith('SQLITE_CONSTRAINT')||/UNIQUE constraint failed/.test(e.message))return json(res,409,{error:'This record conflicts with an existing record.'});console.error('Request error:',e.message);return json(res,500,{error:'Server error. Please retry.'})}
 });
 return server;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 if(process.env.NODE_ENV==='production'){console.error('Production launch disabled until PostgreSQL migration, user provisioning, TLS and security review are complete.');process.exit(1)}
 const server=createServer();server.listen(Number(process.env.PORT||3000),process.env.HOST||'127.0.0.1',()=>console.log('TKS development server running'));
}
