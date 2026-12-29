// Original Node/SQLite implementation. Workflow reference: LAVSMS PromotionController (MIT).
// The upstream PHP code is not included; no account defaults or destructive reset are ported.
const batchDay=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Karachi'});
export function nextSession(label){
 const m=/^(\d{4})[-–](\d{2}|\d{4})$/.exec(label);
 if(!m)return null;
 const n=Number(m[1]),end=Number(m[2]);if((m[2].length===2?(n+1)%100:n+1)!==end)return null;
 return (n+1)+'–'+String((n+2)%100).padStart(2,'0');
}
const batchRank=g=>g.toLowerCase().includes('nursery')?-2:g.toLowerCase().startsWith('kg')?-1: /^grade\s*\d+$/i.test(g)?Number(g.match(/\d+/)[0]):null;
const batchKey=(c,r)=>JSON.stringify([c,r.toLowerCase()]);
const batchHash=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(data))))).map(x=>x.toString(16).padStart(2,'0')).join('');
const batchValidDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const incoming="WITH incoming AS (SELECT json_extract(value,'$.id') AS id,json_extract(value,'$.admission_no') AS admission_no,json_extract(value,'$.name') AS name,json_extract(value,'$.guardian') AS guardian,json_extract(value,'$.class_id') AS class_id,json_extract(value,'$.roll') AS roll,json_extract(value,'$.concession') AS concession,json_extract(value,'$.admitted') AS admitted FROM json_each(?)) ";
// Turns one decision per class, plus named exceptions, into one row per active student. Rolls are kept when free.
const ROLLOVER_MAX=15000;
function expandRollover(plan,students,cls,fail){
 const issues=[];if(!plan||typeof plan!=='object'||!Array.isArray(plan.classes)||plan.classes.length>1000||!Array.isArray(plan.exceptions??[])||(plan.exceptions??[]).length>500)fail(400,'Choose an outcome for each class, with up to 500 exceptions.');
 const label=c=>c.grade+' '+c.section,rule=new Map(),special=new Map(),active=students.filter(s=>s.status==='active');
 for(const r of plan.classes){if(!cls.has(r?.class_id)||rule.has(r.class_id)||!['promote','retain','graduate'].includes(r.outcome)||(r.outcome==='promote'&&!cls.has(r.to_class_id)))fail(400,'Each class needs one outcome and a valid destination.');rule.set(r.class_id,r)}
 for(const e of plan.exceptions??[]){if(!students.some(s=>s.id===e?.student_id&&s.status==='active')||special.has(e.student_id)||!['promote','retain','graduate'].includes(e.outcome)||(e.outcome==='promote'&&!cls.has(e.to_class_id)))fail(400,'Each exception needs one active student, one outcome and a valid destination.');special.set(e.student_id,e)}
 const missing=[...new Set(active.filter(s=>!special.has(s.id)&&!rule.has(s.class_id)).map(s=>s.class_id))];for(const c of missing.slice(0,20))issues.push('Choose what happens to '+label(cls.get(c))+'.');
 const rows=active.filter(s=>special.has(s.id)||rule.has(s.class_id)).map(s=>{const d=special.get(s.id)||rule.get(s.class_id);return {s,outcome:d.outcome,to:d.outcome==='promote'?d.to_class_id:s.class_id,wish:typeof d.roll==='string'&&d.roll.trim()?d.roll.trim():s.roll}});
 const moving=new Set(rows.filter(r=>r.outcome==='promote').map(r=>r.s.id)),used=new Map(),take=c=>used.get(c)||used.set(c,new Set()).get(c);
 for(const s of students)if(!moving.has(s.id))take(s.class_id).add(s.roll.toLowerCase());
 let renumbered=0;const next=new Map(),order=rows.filter(r=>r.outcome==='promote').sort((a,b)=>a.to.localeCompare(b.to)||a.s.class_id.localeCompare(b.s.class_id)||a.s.roll.localeCompare(b.s.roll,undefined,{numeric:true})||a.s.admission_no.localeCompare(b.s.admission_no));
 for(const r of order){const t=take(r.to);if(!t.has(r.wish.toLowerCase())){t.add(r.wish.toLowerCase());r.roll=r.wish}}
 for(const r of order)if(!r.roll){const t=take(r.to);let n=next.get(r.to)??Math.max(0,...[...t].map(x=>/^\d{1,6}$/.test(x)?Number(x):0));do n++;while(t.has(String(n)));next.set(r.to,n);t.add(String(n));r.roll=String(n);renumbered++}
 return {issues,renumbered,rows:rows.map(r=>({student_id:r.s.id,outcome:r.outcome,...(r.outcome==='promote'?{to_class_id:r.to,roll:r.roll}:{})}))};
}
export async function batchAdminApi({db,u,path,method,readBody,fail,uuid,now,params}){
 if(!path.startsWith('/api/admin/batches'))return null;
 if(u.role!=='admin')fail(403,'Batch operations are restricted to school administration.');
 const s=u.school_id,day=batchDay(),op=(sql,...args)=>({sql,args}),ok=(data,status=200)=>({data,status});
 const school=await db.one('SELECT session FROM schools WHERE id=?',[s]);
 if(path==='/api/admin/batches'&&method==='GET')return ok({session:school.session,next_session:nextSession(school.session),runs:await db.all('SELECT b.*,u.name AS actor FROM admin_batch_runs b JOIN users u ON u.school_id=b.school_id AND u.id=b.actor_id WHERE b.school_id=? ORDER BY b.created_at DESC LIMIT 100',[s])});
 const detail=path.match(/^\/api\/admin\/batches\/([a-zA-Z0-9-]+)\/items$/);
 if(detail&&method==='GET'){
  const run=await db.one('SELECT * FROM admin_batch_runs WHERE school_id=? AND id=?',[s,detail[1]]);if(!run)fail(404,'Batch not found.');
  const items=await db.all('SELECT i.*,st.name,st.admission_no,f.grade AS from_grade,f.section AS from_section,t.grade AS to_grade,t.section AS to_section FROM admin_batch_items i JOIN students st ON st.school_id=i.school_id AND st.id=i.student_id LEFT JOIN classes f ON f.school_id=i.school_id AND f.id=i.from_class_id JOIN classes t ON t.school_id=i.school_id AND t.id=i.to_class_id WHERE i.school_id=? AND i.run_id=? ORDER BY st.admission_no LIMIT 200',[s,run.id]);
  const groups=await db.all("SELECT i.outcome,COALESCE(f.grade||' '||f.section,'—') AS from_class,t.grade||' '||t.section AS to_class,COUNT(*) AS n FROM admin_batch_items i LEFT JOIN classes f ON f.school_id=i.school_id AND f.id=i.from_class_id JOIN classes t ON t.school_id=i.school_id AND t.id=i.to_class_id WHERE i.school_id=? AND i.run_id=? GROUP BY i.outcome,i.from_class_id,i.to_class_id ORDER BY from_class,i.outcome,to_class",[s,run.id]);return ok({run,items,groups});
 }
 if(!['/api/admin/batches/validate','/api/admin/batches/commit'].includes(path)||method!=='POST')fail(404,'Batch route not found.');
 const b=await readBody(),kind=b.kind,commit=path.endsWith('/commit');
 if(!['admissions','promotion','rollover'].includes(kind))fail(400,'Choose a valid batch operation.');
 const whole=kind==='rollover'&&b.plan!==undefined;if(!whole&&(!Array.isArray(b.rows)||!b.rows.length||b.rows.length>(kind==='rollover'?1000:500)))fail(400,'Provide 1–'+(kind==='rollover'?1000:500)+' rows per batch.');
 const cs=await db.all('SELECT * FROM classes WHERE school_id=?',[s]),cls=new Map(cs.map(c=>[c.id,c])),students=await db.all('SELECT id,admission_no,class_id,roll,status,concession,admitted FROM students WHERE school_id=?',[s]),studentBy=new Map(students.map(x=>[x.id,x]));
 let renumbered=0;const planIssues=[];
 if(whole){if(students.filter(x=>x.status==='active').length>ROLLOVER_MAX)fail(400,'A rollover covers up to '+ROLLOVER_MAX.toLocaleString('en-PK')+' active students.');const x=expandRollover(b.plan,students,cls,fail);b.rows=x.rows;renumbered=x.renumbered;planIssues.push(...x.issues);if(!b.rows.length)fail(400,'There are no active students to roll over.')}
 const known=new Map();let siblings=0;
 const errors=[],rows=[],seen=new Set(),err=(i,m)=>errors.push({row:i+1,message:m}),trim=(v,max)=>typeof v==='string'&&v.trim()&&v.length<=max?v.trim():null,runErrors=planIssues;
 const session=school.session,next=kind==='rollover'?nextSession(session):session;
 if(kind==='rollover'&&(!next||b.to_session!==next))runErrors.push('Next academic session must be '+(next||'a valid consecutive year')+'.');
 if(kind==='rollover'&&await db.one("SELECT id FROM admin_batch_runs WHERE school_id=? AND kind='rollover' AND effective_on>=?",[s,day]))runErrors.push('An academic rollover has already occurred today or later.');
 if(kind!=='admissions'){
  const block=await db.all("SELECT student_id FROM attendance WHERE school_id=? AND day>=? UNION SELECT m.student_id FROM marks m JOIN exam_subjects es ON es.school_id=m.school_id AND es.id=m.subject_id JOIN exams e ON e.school_id=es.school_id AND e.id=es.exam_id WHERE m.school_id=? AND e.date>=? UNION SELECT student_id FROM student_lifecycle_events WHERE school_id=? AND effective_on>=?",[s,day,s,day,s,day]),blocked=new Set(block.map(x=>x.student_id));
  let busy=0;
  for(const [i,v] of b.rows.entries()){
   const st=studentBy.get(v?.student_id),outcome=v?.outcome;
   if(!st||st.status!=='active'){err(i,'Student is not actively enrolled in this school.');continue;}
   if(seen.has(st.id)){err(i,'Duplicate student.');continue;}seen.add(st.id);
   if(!['promote','retain','graduate'].includes(outcome)||(kind==='promotion'&&outcome!=='promote')){err(i,'Invalid outcome for this operation.');continue;}
   let c=outcome==='promote'?cls.get(v.to_class_id):cls.get(st.class_id),roll=outcome==='promote'?trim(v.roll,20):st.roll;
   if(!c||!roll){err(i,'A valid destination and roll number are required.');continue;}
   if(outcome==='promote'&&(batchRank(cls.get(st.class_id).grade)===null||batchRank(c.grade)===null||batchRank(c.grade)<=batchRank(cls.get(st.class_id).grade))){err(i,'Promotion requires a higher recognized grade.');continue;}
   if(outcome!=='graduate'&&st.concession>c.monthly_fee){err(i,'Concession exceeds destination tuition.');continue;}
   if(blocked.has(st.id)){busy++;if(!whole)err(i,'Attendance, marks or enrollment change already posted on or after today.');continue;}
   rows.push({id:st.id,admission_no:st.admission_no,outcome,from_class:st.class_id,from_roll:st.roll,concession:st.concession,to_class:c.id,to_roll:roll,to_status:outcome==='graduate'?'inactive':'active'});
  }
  if(whole&&busy)runErrors.push(busy+(busy===1?' student already has':' students already have')+' attendance, marks or a class change dated today. Run the rollover before the school day starts.');
  if(kind==='rollover'&&!planIssues.length&&students.some(x=>x.status==='active'&&!seen.has(x.id)))runErrors.push('The rollover must include every active student, with an explicit outcome.');
  const planned=new Map(rows.map(x=>[x.id,x])),rolls=new Map(),counts=new Map();
  for(const st of students){
   const p=planned.get(st.id),c=p?.to_class||st.class_id,r=p?.to_roll||st.roll,status=p?.to_status||st.status,key=batchKey(c,r);
   if(rolls.has(key))runErrors.push('Duplicate final roll '+r+' in '+cls.get(c)?.grade+' '+cls.get(c)?.section+'.');rolls.set(key,st.id);
   if(status==='active')counts.set(c,(counts.get(c)||0)+1);
  }
  for(const [c,count] of counts)if(count>cls.get(c).capacity)runErrors.push('Final enrollment exceeds capacity in '+cls.get(c).grade+' '+cls.get(c).section+' ('+count+' students, '+cls.get(c).capacity+' seats).');
 }else{
  const admissions=new Set(students.map(x=>x.admission_no.toLowerCase())),rolls=new Set(students.map(x=>batchKey(x.class_id,x.roll))),counts=new Map();
  for(const g of await db.all('SELECT id,name,phone FROM guardians WHERE school_id=?',[s]))known.set(g.phone+'|'+g.name.toLowerCase(),g.id);
  const families=new Set(known.keys());
  for(const st of students)if(st.status==='active')counts.set(st.class_id,(counts.get(st.class_id)||0)+1);
  for(const [i,v] of b.rows.entries()){
   const admission=trim(v?.admission_no,40),name=trim(v?.name,120),guardian=trim(v?.guardian,120),roll=trim(v?.roll,20);
   const c=cs.find(x=>typeof v?.grade==='string'&&typeof v?.section==='string'&&x.grade.toLowerCase()===v.grade.trim().toLowerCase()&&x.section.toLowerCase()===v.section.trim().toLowerCase());
   const concession=typeof v?.concession==='string'&&/^\d+$/.test(v.concession.trim())?Number(v.concession):v?.concession;
   if(!admission||!name||!guardian||!roll||!c||!batchValidDate(v.admitted)||v.admitted>day||!Number.isInteger(concession)||concession<0||concession>c.monthly_fee){err(i,'Check required fields, class/section, admitted date and concession.');continue;}
   const details=familyDetails(v,v.admitted);if(details.error){err(i,details.error);continue;}
   let contact=null;if(typeof v.guardian_phone==='string'&&v.guardian_phone.trim()){contact=familyGuardian({name:guardian,phone:v.guardian_phone});if(contact.error){err(i,contact.error);continue;}contact.relation=familyRelation(v.relation);if(!contact.relation){err(i,'Relation must be one of: '+guardianRelations.join(', ')+'.');continue;}}
   const key=batchKey(c.id,roll);
   if(admissions.has(admission.toLowerCase())||rolls.has(key)){err(i,'Duplicate admission number or class roll.');continue;}
   if((counts.get(c.id)||0)>=c.capacity){err(i,'Destination class is full.');continue;}
   admissions.add(admission.toLowerCase());rolls.add(key);counts.set(c.id,(counts.get(c.id)||0)+1);
   rows.push({admission_no:admission,name,guardian,class_id:c.id,roll,concession,admitted:v.admitted,date_of_birth:details.date_of_birth,gender:details.gender,address:details.address,phone:contact?.phone||null,relation:contact?.relation||null});
   if(contact){const k=contact.phone+'|'+guardian.toLowerCase();if(families.has(k))siblings++;families.add(k)}
  }
 }
 const valid=!errors.length&&!runErrors.length&&rows.length===b.rows.length,token=valid?await batchHash({school:s,session,next,day,kind,rows}):null;
 const preview={valid,errors:errors.slice(0,100),error_total:errors.length,issues:runErrors.slice(0,100),token,count:rows.length,from_session:session,to_session:next,effective_on:day,
  summary:kind==='admissions'?{admit:rows.length,...(siblings?{'joined to an existing family':siblings}:{}),...(rows.some(x=>!x.phone)?{'without a contact number':rows.filter(x=>!x.phone).length}:{})}:Object.fromEntries(['promote','retain','graduate'].map(k=>[k,rows.filter(x=>x.outcome===k).length]).concat(renumbered?[['given a new roll number',renumbered]]:[]))};
 if(!commit)return ok(preview);
 if(!valid)fail(409,'Batch validation failed. Review errors before committing.');
 if(typeof b.token!=='string'||b.token!==token)fail(409,'The validated plan changed. Validate again before committing.');
 const id=uuid(),ts=now(),jobArgs=[id,s,kind,session,next,day,rows.length,u.id,ts],job="INSERT INTO admin_batch_runs SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM schools WHERE id=? AND session=?)";
 const present="EXISTS(SELECT 1 FROM admin_batch_runs WHERE school_id=? AND id=?)";
 const audit=op("INSERT INTO audit SELECT ?,?,?,?,?,? WHERE "+present,uuid(),s,u.id,'admin.batch_'+kind,id,ts,s,id);
 let ops;
 if(kind==='admissions'){
  const created=new Map(),payload=JSON.stringify(rows.map(x=>{const k=x.phone&&x.phone+'|'+x.guardian.toLowerCase();if(k&&!known.has(k)&&!created.has(k))created.set(k,{id:uuid(),name:x.guardian,phone:x.phone});return {...x,id:uuid(),guardian_id:k?known.get(k)||created.get(k).id:null}})),people=JSON.stringify([...created.values()]);
  const guard=" AND NOT EXISTS(SELECT 1 FROM incoming i LEFT JOIN classes c ON c.school_id=? AND c.id=i.class_id WHERE c.id IS NULL OR i.concession>c.monthly_fee OR EXISTS(SELECT 1 FROM students st WHERE st.school_id=c.school_id AND (lower(st.admission_no)=lower(i.admission_no) OR (st.class_id=i.class_id AND lower(st.roll)=lower(i.roll))))) AND NOT EXISTS(SELECT 1 FROM classes c WHERE c.school_id=? AND (SELECT COUNT(*) FROM students st WHERE st.school_id=c.school_id AND st.class_id=c.id AND st.status='active')+(SELECT COUNT(*) FROM incoming i WHERE i.class_id=c.id)>c.capacity)";
  ops=[op(incoming+job+guard,payload,...jobArgs,s,session,s,s),
   op(incoming+"INSERT INTO students SELECT id,?,class_id,admission_no,name,guardian,roll,'active',0,admitted FROM incoming WHERE "+present,payload,s,s,id),
   op("INSERT INTO student_profiles SELECT json_extract(value,'$.id'),?,json_extract(value,'$.date_of_birth'),json_extract(value,'$.gender'),json_extract(value,'$.address'),? FROM json_each(?) WHERE "+present,s,ts,payload,s,id),
   op("INSERT INTO guardians SELECT json_extract(value,'$.id'),?,json_extract(value,'$.name'),json_extract(value,'$.phone'),NULL,NULL,? FROM json_each(?) WHERE "+present,s,ts,people,s,id),
   op("INSERT INTO student_guardians SELECT ?,json_extract(value,'$.id'),json_extract(value,'$.guardian_id'),json_extract(value,'$.relation'),1,1 FROM json_each(?) WHERE json_extract(value,'$.guardian_id') IS NOT NULL AND "+present,s,payload,s,id),
   op(incoming+"INSERT INTO control_requests SELECT lower(hex(randomblob(16))),?,'student_concession',id,0,concession,NULL,NULL,'Bulk admission import',?,? FROM incoming WHERE concession>0 AND "+present,payload,s,u.id,ts,s,id),
   op(incoming+"INSERT INTO admin_batch_items SELECT ?,?,id,'admit',NULL,NULL,class_id,roll FROM incoming WHERE "+present,payload,s,id,s,id),audit];
 }else{
  // Write the plan, let the database check all of it against the live records, then move everyone by primary key.
  const items='FROM admin_batch_items WHERE school_id=? AND run_id=?';ops=[op(job,...jobArgs,s,session)];
  for(let i=0;i<rows.length;i+=1000)ops.push(op("INSERT INTO admin_batch_items SELECT ?,?,json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),json_extract(value,'$[3]'),json_extract(value,'$[4]'),json_extract(value,'$[5]') FROM json_each(?) WHERE "+present,s,id,JSON.stringify(rows.slice(i,i+1000).map(r=>[r.id,r.outcome,r.from_class,r.from_roll,r.to_class,r.to_roll])),s,id));
  ops.push(op('INSERT INTO admin_batch_seals SELECT ?,? WHERE '+present,s,id,s,id),
   op("INSERT INTO student_lifecycle_events SELECT lower(hex(randomblob(16))),school_id,student_id,CASE outcome WHEN 'graduate' THEN 'withdrawal' ELSE 'promotion' END,from_class_id,to_class_id,from_roll,to_roll,'active',CASE outcome WHEN 'graduate' THEN 'inactive' ELSE 'active' END,?,CASE outcome WHEN 'graduate' THEN 'Graduation during academic rollover' ELSE 'Validated batch promotion' END,?,? "+items+" AND outcome<>'retain'",day,u.id,ts,s,id),
   // Park moving rolls in an unreachable temporary namespace to support simultaneous class moves.
   op("UPDATE students SET roll='~bulk:'||?||':'||id WHERE school_id=? AND id IN(SELECT student_id "+items+" AND outcome='promote')",id,s,s,id),
   op("UPDATE students SET class_id=i.to_class_id,roll=i.to_roll,status=CASE i.outcome WHEN 'graduate' THEN 'inactive' ELSE 'active' END FROM admin_batch_items i WHERE i.school_id=? AND i.run_id=? AND i.outcome<>'retain' AND students.school_id=i.school_id AND students.id=i.student_id",s,id));
  if(kind==='rollover')ops.push(op('UPDATE schools SET session=? WHERE id=? AND '+present,next,s,s,id),op('UPDATE school_timetable SET archived=1 WHERE school_id=? AND archived=0 AND '+present,s,s,id),op('UPDATE school_homework SET archived=1,updated_at=? WHERE school_id=? AND archived=0 AND '+present,ts,s,s,id));
  ops.push(audit);
 }
 const result=await db.batch(ops);
 // D1 and SQLite execute batches atomically. Verify the inserted job, independent of CTE change reporting.
 if(!await db.one('SELECT id FROM admin_batch_runs WHERE school_id=? AND id=?',[s,id]))fail(409,'School records changed during review. No changes were applied; validate again.');
 return ok({id,count:rows.length,summary:preview.summary,session:next},201);
}

