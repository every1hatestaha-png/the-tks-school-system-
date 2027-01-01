// School communications; in-app delivery only. All access is scoped to verified identities.
export async function communicationsApi({db,u,path,method,params,readBody,fail,uuid,now}){
 if(path!=='/api/comms'&&!path.startsWith('/api/comms/'))return null;
 const school=u.school_id,role=u.role,admin=role==='admin',teacher=role==='teacher',accountant=role==='accountant',parent=role==='parent',staff=admin||teacher||accountant,today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Karachi'});
 const ok=(data,status=200)=>({status,data}),op=(sql,...args)=>({sql,args}),need=(condition,msg='This communications action is not available to your role.')=>{if(!condition)fail(403,msg)};
 const str=(v,label,min=1,max=1500)=>{if(typeof v!=='string'||v.trim().length<min||v.length>max)fail(400,label+' must be '+min+'–'+max+' characters.');return v.trim()};
 const key=v=>{if(typeof v!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v))fail(400,'A unique request ID is required.');return v.toLowerCase()};
 const day=v=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||isNaN(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v||v>today)fail(400,'Choose a valid date no later than today.');return v};
 const month=v=>{if(typeof v!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(v)||v>today.slice(0,7))fail(400,'Choose a valid billing month.');return v};
 const offset=()=>{const v=params.get('offset')||'0';if(!/^\d{1,6}$/.test(v)||Number(v)>100000)fail(400,'Invalid page offset.');return Number(v)};
 const audit=(event,id,changed=false)=>op('INSERT INTO audit SELECT ?,?,?,?,?,?'+(changed?' WHERE changes()>0':''),uuid(),school,u.id,event,id,now());
 const page=100,authorScope=admin?{sql:'',args:[]}:{sql:' AND m.created_by=?',args:[u.id]};
 const classCheck=async id=>{if(typeof id!=='string'||!id)fail(400,'Choose a class.');const row=await db.one('SELECT c.id,c.grade,c.section FROM classes c WHERE c.school_id=? AND c.id=?'+(teacher?' AND EXISTS(SELECT 1 FROM teacher_classes t WHERE t.school_id=c.school_id AND t.class_id=c.id AND t.user_id=?)':''),[school,id,...(teacher?[u.id]:[])]);if(!row)fail(404,'Class not found or not assigned.');return row};
 const currentStudent=async id=>{const s=await db.one("SELECT id,class_id,name,admission_no FROM students WHERE school_id=? AND id=? AND status='active'",[school,id]);if(!s)fail(404,'Active student not found.');await classCheck(s.class_id);return s};
 const getMessage=async id=>{need(staff);const m=await db.one('SELECT m.* FROM comm_message_status m WHERE m.school_id=? AND m.id=?'+authorScope.sql,[school,id,...authorScope.args]);if(!m)fail(404,'Communication request not found.');return m};
 const inboxItem=async id=>{const m=await db.one("SELECT m.id,m.kind,m.audience,m.title,m.body,m.student_id AS about_id,CASE WHEN m.audience='guardian' THEN (SELECT k.name FROM students k WHERE k.school_id=m.school_id AND k.id=m.student_id) END AS about,m.ack_required,m.source_id,m.source_period,m.source_state,r.delivered_at,x.created_at AS read_at,a.created_at AS acknowledged_at,author.name AS author_name FROM comm_inbox_scope r JOIN comm_messages m ON m.school_id=r.school_id AND m.id=r.message_id JOIN users author ON author.school_id=m.school_id AND author.id=m.created_by LEFT JOIN comm_reads x ON x.school_id=r.school_id AND x.message_id=r.message_id AND x.user_id=r.user_id LEFT JOIN comm_acknowledgements a ON a.school_id=r.school_id AND a.message_id=r.message_id AND a.user_id=r.user_id WHERE r.school_id=? AND r.user_id=? AND r.message_id=?",[school,u.id,id]);if(!m)fail(404,'Notice not found or no longer available.');return m};
 const caseItem=async id=>{need(staff||parent);const c=await db.one("SELECT c.*,s.name AS student_name,s.admission_no FROM comm_case_status c JOIN comm_case_access a ON a.school_id=c.school_id AND a.case_id=c.id JOIN students s ON s.school_id=c.school_id AND s.id=c.student_id WHERE c.school_id=? AND c.id=? AND a.user_id=?",[school,id,u.id]);if(!c)fail(404,'Parent inquiry not found or no longer available.');return c};
 const sourcePerm=kind=>kind==='fee'?admin||accountant:kind==='attendance'||kind==='result'?admin||teacher:kind==='notice'?admin||teacher:false;
 const statsSql="(SELECT COUNT(*) FROM comm_recipients r WHERE r.school_id=m.school_id AND r.message_id=m.id) AS recipients,(SELECT COUNT(*) FROM comm_reads r WHERE r.school_id=m.school_id AND r.message_id=m.id) AS reads,(SELECT COUNT(*) FROM comm_acknowledgements a WHERE a.school_id=m.school_id AND a.message_id=m.id) AS acknowledgements";
 const countInbox=()=>db.one("SELECT COUNT(*) total,COALESCE(SUM(x.user_id IS NULL),0) unread,COALESCE(SUM(r.ack_required=1 AND a.user_id IS NULL),0) awaiting_ack FROM comm_inbox_scope r LEFT JOIN comm_reads x ON x.school_id=r.school_id AND x.message_id=r.message_id AND x.user_id=r.user_id LEFT JOIN comm_acknowledgements a ON a.school_id=r.school_id AND a.message_id=r.message_id AND a.user_id=r.user_id WHERE r.school_id=? AND r.user_id=?",[school,u.id]);
 if(path==='/api/comms'&&method==='GET'){
  const tab=params.get('tab')||'inbox',o=offset(),inbox=await countInbox();
  if(tab==='inbox'){
   const messages=await db.all("SELECT m.id,m.kind,m.title,substr(m.body,1,190) AS preview,CASE WHEN m.audience='guardian' THEN (SELECT k.name FROM students k WHERE k.school_id=m.school_id AND k.id=m.student_id) END AS about,m.ack_required,r.delivered_at,x.created_at AS read_at,a.created_at AS acknowledged_at FROM comm_inbox_scope r JOIN comm_messages m ON m.school_id=r.school_id AND m.id=r.message_id LEFT JOIN comm_reads x ON x.school_id=r.school_id AND x.message_id=r.message_id AND x.user_id=r.user_id LEFT JOIN comm_acknowledgements a ON a.school_id=r.school_id AND a.message_id=r.message_id AND a.user_id=r.user_id WHERE r.school_id=? AND r.user_id=? ORDER BY x.user_id IS NOT NULL,r.delivered_at DESC,r.message_id LIMIT ? OFFSET ?",[school,u.id,page,o]);
   return ok({tab,offset:o,page_size:page,total:inbox.total,inbox,messages});
  }
  if(tab==='outbox'){
   need(staff);const status=params.get('status')||'';
   if(status&&!['pending','published','rejected','withdrawn','retracted'].includes(status))fail(400,'Invalid communication state.');
   const scope=' FROM comm_message_status m JOIN users a ON a.school_id=m.school_id AND a.id=m.created_by LEFT JOIN classes c ON c.school_id=m.school_id AND c.id=m.class_id WHERE m.school_id=?'+authorScope.sql+(status?' AND m.status=?':''),args=[school,...authorScope.args,...(status?[status]:[])];
   const total=await db.one('SELECT COUNT(*) n'+scope,args);
   const messages=await db.all('SELECT m.id,m.kind,m.title,m.audience,m.status,m.ack_required,m.created_at,m.reviewed_at,a.name AS author,c.grade,c.section,'+statsSql+scope+" ORDER BY m.status<>'pending',m.created_at DESC,m.id LIMIT ? OFFSET ?",[...args,page,o]);
   return ok({tab,total:total.n,offset:o,page_size:page,inbox,messages});
  }
  if(tab==='cases'){
   need(staff||parent);const scope=' FROM comm_case_status c JOIN comm_case_access a ON a.school_id=c.school_id AND a.case_id=c.id JOIN students s ON s.school_id=c.school_id AND s.id=c.student_id WHERE c.school_id=? AND a.user_id=?',args=[school,u.id];
   const total=await db.one('SELECT COUNT(*) n,COALESCE(SUM(c.status=\'open\'),0) AS open'+scope,args);
   const cases=await db.all('SELECT c.id,c.topic,c.subject,c.status,c.last_activity,c.created_at,s.name AS student_name'+scope+" ORDER BY c.status<>'open',c.last_activity DESC,c.id LIMIT ? OFFSET ?",[...args,page,o]);
   return ok({tab,total:total.n,open:total.open,offset:o,page_size:page,inbox,cases});
  }
  fail(400,'Invalid communications workspace.');
 }
 if(path==='/api/comms/sources'&&method==='GET'){
  const kind=params.get('kind');need(sourcePerm(kind));const cls=await classCheck(params.get('class_id')),o=offset();
  let q,args;
  if(kind==='notice'){
   q="SELECT s.id,s.name,s.admission_no,'' AS detail,NULL AS source_period FROM students s WHERE s.school_id=? AND s.class_id=? AND s.status='active' AND EXISTS(SELECT 1 FROM users p JOIN user_students l ON l.school_id=p.school_id AND l.user_id=p.id WHERE p.school_id=s.school_id AND l.student_id=s.id AND p.role='parent' AND p.active=1)";
   args=[school,cls.id];
  }else if(kind==='attendance'){
   const d=day(params.get('date')||today);
   q="SELECT r.id,s.name,s.admission_no,r.new_status AS detail,r.day AS source_period FROM attendance_revisions r JOIN students s ON s.school_id=r.school_id AND s.id=r.student_id JOIN attendance a ON a.school_id=r.school_id AND a.student_id=r.student_id AND a.day=r.day WHERE r.school_id=? AND s.class_id=? AND s.status='active' AND r.day=? AND r.new_status IN('Absent','Late') AND a.status=r.new_status AND r.rowid=(SELECT z.rowid FROM attendance_revisions z WHERE z.school_id=r.school_id AND z.student_id=r.student_id AND z.day=r.day ORDER BY z.rowid DESC LIMIT 1) AND EXISTS(SELECT 1 FROM users p JOIN user_students l ON l.school_id=p.school_id AND l.user_id=p.id WHERE p.school_id=s.school_id AND l.student_id=s.id AND p.role='parent' AND p.active=1)";
   args=[school,cls.id,d];
  }else if(kind==='fee'){
   const m=month(params.get('month')||today.slice(0,7));
   q="SELECT c.id,s.name,s.admission_no,c.number AS detail,c.month AS source_period FROM finance_invoice_totals c JOIN students s ON s.school_id=c.school_id AND s.id=c.student_id WHERE c.school_id=? AND s.class_id=? AND s.status='active' AND c.month=? AND c.due_date<=? AND c.net_total>COALESCE((SELECT SUM(x.amount) FROM finance_invoice_payment_events x WHERE x.school_id=c.school_id AND x.challan_id=c.id),0) AND EXISTS(SELECT 1 FROM users p JOIN user_students l ON l.school_id=p.school_id AND l.user_id=p.id WHERE p.school_id=s.school_id AND l.student_id=s.id AND p.role='parent' AND p.active=1)";
   args=[school,cls.id,m,today];
  }else{
   q="SELECT e.id,e.name,e.term AS admission_no,e.date AS detail,e.date AS source_period FROM exams e WHERE e.school_id=? AND e.class_id=? AND e.published=1 AND EXISTS(SELECT 1 FROM exam_subjects es JOIN marks x ON x.school_id=es.school_id AND x.subject_id=es.id JOIN students s ON s.school_id=x.school_id AND s.id=x.student_id JOIN user_students l ON l.school_id=s.school_id AND l.student_id=s.id JOIN users r ON r.school_id=l.school_id AND r.id=l.user_id AND r.active=1 AND r.role IN('parent','student') WHERE es.school_id=e.school_id AND es.exam_id=e.id AND s.status='active')";
   args=[school,cls.id];
  }
  const total=await db.one('SELECT COUNT(*) n FROM ('+q+')',args);
  const rows=await db.all("SELECT x.*,"+(kind==='notice'?"0 AS already_queued":"EXISTS(SELECT 1 FROM comm_message_status m WHERE m.school_id=? AND m.kind=? AND m.source_id=x.id AND (m.status='pending' OR (m.status='published' AND (m.kind<>'fee' OR date(m.reviewed_at,'+5 hours')=date('now','+5 hours'))))) AS already_queued")+" FROM ("+q+") x ORDER BY x.name,x.id LIMIT ? OFFSET ?",[...(kind==='notice'?[]:[school,kind]),...args,page,o]);
  return ok({kind,class_id:cls.id,total:total.n,offset:o,page_size:page,rows});
 }
 if(path==='/api/comms/messages'&&method==='POST'){
  const b=await readBody(),kind=b.kind,requestKey=key(b.request_id);if(u.family_login===0&&(kind!=='notice'||b.audience!=='staff'))fail(400,'Notices go to staff only, because student and parent sign-in is turned off.');need(sourcePerm(kind));
  const ack=b.ack_required;if(typeof ack!=='boolean')fail(400,'Choose whether acknowledgement is required.');
  let audience,classId=null,studentId=null,sourceId=null,sourcePeriod=null,sourceState=null,title,body;
  if(kind==='notice'){
   audience=b.audience;need(admin||['class','guardian'].includes(audience),'Only administration can publish school-wide or staff notices.');
   if(!['families','staff','class','guardian'].includes(audience))fail(400,'Choose a valid audience.');
   if(audience==='class'||audience==='guardian')classId=str(b.class_id,'Class',1,160);
   if(audience==='guardian')studentId=str(b.student_id,'Student',1,160);
   title=str(b.title,'Title',3,120);body=str(b.body,'Message',3,1500);
  }else sourceId=str(b.source_id,'Source record',1,160);
  const previous=await db.one('SELECT * FROM comm_messages WHERE school_id=? AND request_key=?',[school,requestKey]);
  if(previous){
   if(previous.created_by===u.id&&previous.kind===kind&&previous.ack_required===Number(ack)&&(kind==='notice'?previous.audience===audience&&previous.class_id===classId&&previous.student_id===studentId&&previous.title===title&&previous.body===body:previous.source_id===sourceId))return ok({id:previous.id,replayed:true});
   fail(409,'Request identifier was already used for different details.');
  }
  if(kind==='notice'){
   if(classId)await classCheck(classId);
   if(studentId){const s=await currentStudent(studentId);if(s.class_id!==classId)fail(404,'Student does not belong to the selected class.');}
  }else if(kind==='attendance'){
   const r=await db.one("SELECT r.* FROM attendance_revisions r JOIN attendance a ON a.school_id=r.school_id AND a.student_id=r.student_id AND a.day=r.day WHERE r.school_id=? AND r.id=? AND r.new_status IN('Absent','Late') AND a.status=r.new_status AND r.rowid=(SELECT z.rowid FROM attendance_revisions z WHERE z.school_id=r.school_id AND z.student_id=r.student_id AND z.day=r.day ORDER BY z.rowid DESC LIMIT 1)",[school,sourceId]);
   if(!r)fail(409,'Attendance record is no longer an eligible absence or lateness.');const s=await currentStudent(r.student_id);
   audience='guardian';classId=s.class_id;studentId=s.id;sourcePeriod=r.day;sourceState=r.new_status;title='Attendance update';body='Attendance on '+r.day+' was recorded as '+r.new_status+'. Open Attendance to review the current record.';
  }else if(kind==='fee'){
   const c=await db.one("SELECT c.* FROM finance_invoice_totals c WHERE c.school_id=? AND c.id=? AND c.due_date<=? AND c.net_total>COALESCE((SELECT SUM(x.amount) FROM finance_invoice_payment_events x WHERE x.school_id=c.school_id AND x.challan_id=c.id),0)",[school,sourceId,today]);
   if(!c)fail(409,'Fee invoice is missing, not due or already settled.');const s=await currentStudent(c.student_id);
   audience='guardian';classId=s.class_id;studentId=s.id;sourcePeriod=c.month;title='Fee reminder';body='A fee balance remains outstanding for '+c.month+'. Open Fees to check the current balance and payment history.';
  }else{
   const e=await db.one('SELECT id,class_id,date FROM exams WHERE school_id=? AND id=? AND published=1',[school,sourceId]);if(!e)fail(409,'Only published assessment results can be announced.');
   await classCheck(e.class_id);audience='class';classId=e.class_id;sourcePeriod=e.date;title='Academic result published';body='An assessment result is available. Open Exams & results to view the authorized published record.';
  }
  if(kind!=='notice'&&await db.one("SELECT 1 FROM comm_message_status WHERE school_id=? AND kind=? AND source_id=? AND (status='pending' OR (status='published' AND (kind<>'fee' OR date(reviewed_at,'+5 hours')=date('now','+5 hours'))))",[school,kind,sourceId]))fail(409,'A notification for this source is already queued or published.');
  const id=uuid();await db.batch([op('INSERT INTO comm_messages VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',id,school,requestKey,kind,audience,classId,studentId,sourceId,sourcePeriod,sourceState,title,body,Number(ack),u.id,now()),audit('comms.requested',id)]);
  return ok({id,status:'pending'},201);
 }
 const detail=path.match(/^\/api\/comms\/outbox\/([^/]+)$/);
 if(detail&&method==='GET'){
  const m=await getMessage(detail[1]),o=offset(),stats=await db.one('SELECT '+statsSql+' FROM comm_messages m WHERE m.school_id=? AND m.id=?',[school,m.id]);
  const eligible=m.status==='pending'?await db.one('SELECT COUNT(*) n FROM comm_eligible_recipients WHERE school_id=? AND message_id=?',[school,m.id]):null;
  const valid=m.status==='pending'?!!await db.one('SELECT 1 FROM comm_message_valid WHERE school_id=? AND id=?',[school,m.id]):null;
  const recipients=admin?await db.all("SELECT r.role,u.name,r.delivered_at,x.created_at read_at,a.created_at acknowledged_at FROM comm_recipients r JOIN users u ON u.school_id=r.school_id AND u.id=r.user_id LEFT JOIN comm_reads x ON x.school_id=r.school_id AND x.message_id=r.message_id AND x.user_id=r.user_id LEFT JOIN comm_acknowledgements a ON a.school_id=r.school_id AND a.message_id=r.message_id AND a.user_id=r.user_id WHERE r.school_id=? AND r.message_id=? ORDER BY u.name,u.id LIMIT ? OFFSET ?",[school,m.id,page,o]):[];
  const target=m.student_id&&await db.one('SELECT name,admission_no FROM students WHERE school_id=? AND id=?',[school,m.student_id]);
  const section=m.class_id&&await db.one('SELECT grade,section FROM classes WHERE school_id=? AND id=?',[school,m.class_id]);
  return ok({message:m,stats,eligible:eligible?.n??null,valid,recipients,target:target||null,section:section||null,offset:o,page_size:page});
 }
 const decision=path.match(/^\/api\/comms\/messages\/([^/]+)\/decision$/);
 if(decision&&method==='POST'){
  const m=await getMessage(decision[1]),b=await readBody(),choice=b.decision,reason=str(b.reason,'Review reason',3,300);
  if(!['published','rejected','withdrawn'].includes(choice))fail(400,'Choose a valid decision.');
  need(choice==='withdrawn'?m.created_by===u.id:admin,'Publication and rejection require administration; only the author can withdraw a pending request.');
  const prior=await db.one('SELECT * FROM comm_decisions WHERE school_id=? AND message_id=?',[school,m.id]);
  if(prior){if(prior.decision===choice&&prior.reason===reason&&prior.actor_id===u.id)return ok({id:m.id,replayed:true});fail(409,'This request already has a final decision.');}
  if(m.status!=='pending')fail(409,'This communication is no longer pending.');
  if(choice==='published'){
   if(!await db.one('SELECT 1 FROM comm_message_valid WHERE school_id=? AND id=?',[school,m.id]))fail(409,'The source record or staff authorization changed. Reject this request and prepare a current one.');
   const n=await db.one('SELECT COUNT(*) n FROM comm_eligible_recipients WHERE school_id=? AND message_id=?',[school,m.id]);
   if(n.n<1||n.n>25000)fail(409,'Publication requires 1–25,000 eligible active accounts. Select a smaller audience or provision eligible accounts.');
  }
  await db.batch([op('INSERT INTO comm_decisions VALUES(?,?,?,?,?,?)',school,m.id,choice,reason,u.id,now()),audit('comms.'+choice,m.id)]);return ok({id:m.id,status:choice},201);
 }
 const retract=path.match(/^\/api\/comms\/messages\/([^/]+)\/retract$/);
 if(retract&&method==='POST'){
  need(admin);const m=await getMessage(retract[1]),b=await readBody(),reason=str(b.reason,'Retraction reason',3,300),prior=await db.one('SELECT * FROM comm_retractions WHERE school_id=? AND message_id=?',[school,m.id]);
  if(prior){if(prior.reason===reason&&prior.actor_id===u.id)return ok({id:m.id,replayed:true});fail(409,'Notice already retracted.');}
  if(m.status!=='published')fail(409,'Only published messages can be retracted.');
  await db.batch([op('INSERT INTO comm_retractions VALUES(?,?,?,?,?)',school,m.id,reason,u.id,now()),audit('comms.retracted',m.id)]);return ok({id:m.id,status:'retracted'},201);
 }
 const inboxDetail=path.match(/^\/api\/comms\/inbox\/([^/]+)$/);
 if(inboxDetail&&method==='GET')return ok(await inboxItem(inboxDetail[1]));
 const activity=path.match(/^\/api\/comms\/inbox\/([^/]+)\/(read|ack)$/);
 if(activity&&method==='POST'){
  const m=await inboxItem(activity[1]),action=activity[2];
  if(action==='ack'&&(!m.ack_required||!m.read_at))fail(409,'Open the notice first; acknowledgement must have been requested.');
  const old=action==='read'?m.read_at:m.acknowledged_at;if(old)return ok({id:m.id,replayed:true});
  await db.batch([op('INSERT INTO '+(action==='read'?'comm_reads':'comm_acknowledgements')+' VALUES(?,?,?,?) ON CONFLICT(school_id,message_id,user_id) DO NOTHING',school,m.id,u.id,now()),audit('comms.'+(action==='read'?'read':'acknowledged'),m.id,true)]);
  return ok({id:m.id},201);
 }
 if(path==='/api/comms/cases'&&method==='POST'){
  need(parent,'Only a linked parent can start a parent inquiry.');const b=await readBody(),requestKey=key(b.request_id),topic=b.topic,subject=str(b.subject,'Subject',3,120),body=str(b.body,'Message',3,1500);
  if(!['Academic','Attendance','Fees','General'].includes(topic))fail(400,'Choose a valid inquiry topic.');
  const old=await db.one('SELECT * FROM comm_cases WHERE school_id=? AND request_key=?',[school,requestKey]);
  if(old){if(old.parent_id===u.id&&old.student_id===u.student_id&&old.topic===topic&&old.subject===subject&&old.body===body)return ok({id:old.id,replayed:true});fail(409,'Request identifier already used.');}
  if(!u.student_id||!await db.one("SELECT 1 FROM students WHERE school_id=? AND id=? AND status='active'",[school,u.student_id]))fail(409,'An active linked student is required.');
  const id=uuid();await db.batch([op('INSERT INTO comm_cases VALUES(?,?,?,?,?,?,?,?,?)',id,school,requestKey,u.id,u.student_id,topic,subject,body,now()),audit('comms.case_opened',id)]);return ok({id},201);
 }
 const caseDetail=path.match(/^\/api\/comms\/cases\/([^/]+)$/);
 if(caseDetail&&method==='GET'){
  const c=await caseItem(caseDetail[1]),o=offset(),n=await db.one('SELECT COUNT(*) n FROM comm_case_posts WHERE school_id=? AND case_id=?',[school,c.id]);
  const posts=await db.all("SELECT p.id,p.body,p.created_at,a.name AS author_name,a.role AS author_role FROM comm_case_posts p JOIN users a ON a.school_id=p.school_id AND a.id=p.actor_id WHERE p.school_id=? AND p.case_id=? ORDER BY p.created_at DESC,p.id DESC LIMIT ? OFFSET ?",[school,c.id,page,o]);
  // Parent sees only their own case; staff can see current assigned cases, and administration sees all.
  return ok({case:c,posts,total:n.n,offset:o,page_size:page});
 }
 const post=path.match(/^\/api\/comms\/cases\/([^/]+)\/reply$/);
 if(post&&method==='POST'){
  const c=await caseItem(post[1]),b=await readBody(),requestKey=key(b.request_id),body=str(b.body,'Reply',3,1500),old=await db.one('SELECT * FROM comm_case_posts WHERE school_id=? AND request_key=?',[school,requestKey]);
  if(old){if(old.case_id===c.id&&old.actor_id===u.id&&old.body===body)return ok({id:old.id,replayed:true});fail(409,'Request identifier already used.');}
  if(c.status!=='open')fail(409,'This inquiry is closed.');const id=uuid();
  await db.batch([op('INSERT INTO comm_case_posts VALUES(?,?,?,?,?,?,?)',id,school,c.id,requestKey,u.id,body,now()),audit('comms.case_replied',c.id)]);return ok({id},201);
 }
 const close=path.match(/^\/api\/comms\/cases\/([^/]+)\/close$/);
 if(close&&method==='POST'){
  need(admin||parent);const c=await caseItem(close[1]),b=await readBody(),reason=str(b.reason,'Closure reason',3,300),old=await db.one('SELECT * FROM comm_case_closures WHERE school_id=? AND case_id=?',[school,c.id]);
  if(old){if(old.reason===reason&&old.actor_id===u.id)return ok({id:c.id,replayed:true});fail(409,'Inquiry already closed.');}
  await db.batch([op('INSERT INTO comm_case_closures VALUES(?,?,?,?,?)',school,c.id,u.id,reason,now()),audit('comms.case_closed',c.id)]);return ok({id:c.id,status:'closed'},201);
 }
 fail(404,'Communications route not found.');
}

