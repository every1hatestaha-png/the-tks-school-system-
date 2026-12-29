// Student details, guardian contacts shared by siblings, and the children of a parent account.
const guardianRelations=['Father','Mother','Grandparent','Sibling','Uncle or aunt','Guardian','Other'];
// Store international format. Accepts 0300 1234567, 3001234567 (Excel drops the zero), 042…, 0092… and +….
function familyPhone(v){
 if(typeof v!=='string')return null;let s=v.replace(/[\s().-]/g,'');
 if(/^00[1-9]/.test(s))s='+'+s.slice(2);else if(/^0[1-9]\d{8,9}$/.test(s))s='+92'+s.slice(1);else if(/^92\d{9,10}$/.test(s))s='+'+s;else if(/^3\d{9}$/.test(s))s='+92'+s;
 return /^\+92/.test(s)?(/^\+92[1-9]\d{8,9}$/.test(s)?s:null):/^\+[1-9]\d{7,14}$/.test(s)?s:null;
}
const familyDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
// Returns the cleaned details or a message explaining what is wrong.
function familyDetails(b,admitted){
 const clean=v=>v==null||(typeof v==='string'&&!v.trim())?null:v,dob=clean(b.date_of_birth),gender=clean(b.gender),address=clean(b.address);
 if(dob!==null&&(!familyDate(dob)||dob>=admitted||Number(admitted.slice(0,4))-Number(dob.slice(0,4))>30))return {error:'Date of birth must be a real date before admission (YYYY-MM-DD).'};
 const g=gender===null?null:['Female','Male','Other'].find(x=>typeof gender==='string'&&x.toLowerCase()===gender.trim().toLowerCase());
 if(g===undefined)return {error:'Gender must be Female, Male or Other.'};
 if(address!==null&&(typeof address!=='string'||address.trim().length<3||address.length>300))return {error:'Address must be 3–300 characters.'};
 return {date_of_birth:dob,gender:g,address:address&&address.trim()};
}
function familyGuardian(b){
 const name=typeof b.name==='string'?b.name.trim():'',phone=familyPhone(b.phone),blank=v=>v==null||v==='',alt=blank(b.alt_phone)?null:familyPhone(b.alt_phone),email=blank(b.email)?null:typeof b.email==='string'?b.email.trim().toLowerCase():'';
 if(!name||name.length>120)return {error:'Guardian name is required (max 120 characters).'};
 if(!phone)return {error:'Enter a valid guardian phone, such as 0300 1234567 or +971501234567.'};
 if(!blank(b.alt_phone)&&!alt)return {error:'The second phone number is not valid.'};
 if(email!==null&&(email.length>200||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))return {error:'The guardian email is not valid.'};
 return {name,phone,alt_phone:alt,email};
}
const familyRelation=v=>v==null||v===''?'Guardian':guardianRelations.find(r=>typeof v==='string'&&r.toLowerCase()===v.trim().toLowerCase());
export async function familiesApi({db,u,path,method,params,readBody,fail,uuid,now}){
 const school=u.school_id,admin=u.role==='admin',office=admin||u.role==='accountant',home=['parent','student'].includes(u.role);
 const op=(sql,...args)=>({sql,args}),ok=(data,status=200)=>({data,status}),audit=(event,id)=>op('INSERT INTO audit VALUES(?,?,?,?,?,?)',uuid(),school,u.id,event,id,now());
 const checked=x=>{if(x.error)fail(400,x.error);return x},manage=()=>{if(!admin)fail(403,'Only administration can change family records.')};
 if(path==='/api/family'&&method==='GET'){
  if(u.role!=='parent')fail(403,'This view is for parent accounts.');const day=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Karachi'});
  return ok(await db.all(`SELECT s.id,s.name,s.status,c.grade,c.section,(SELECT a.status FROM attendance a WHERE a.school_id=s.school_id AND a.student_id=s.id AND a.day=?) AS attendance,
   COALESCE((SELECT SUM(i.net_total-COALESCE((SELECT SUM(p.amount) FROM finance_invoice_payment_events p WHERE p.school_id=i.school_id AND p.challan_id=i.id),0)) FROM finance_invoice_totals i WHERE i.school_id=s.school_id AND i.student_id=s.id),0) AS outstanding
   FROM user_students l JOIN students s ON s.school_id=l.school_id AND s.id=l.student_id JOIN classes c ON c.school_id=s.school_id AND c.id=s.class_id WHERE l.school_id=? AND l.user_id=? ORDER BY s.status,s.name,s.id`,[day,school,u.id]));
 }
 if(path==='/api/guardians'&&method==='GET'){
  if(!office)fail(403,'Guardian search is restricted to the school office.');
  const q=(params.get('q')||'').trim().toLowerCase();if(q.length<3||q.length>100)fail(400,'Type at least 3 characters of a name or phone number.');
  const digits=q.replace(/[\s().+-]/g,''),phone=/^\d{3,}$/.test(digits)?digits.replace(/^0+/,''):'';
  return ok(await db.all(`SELECT g.id,g.name,g.phone,g.alt_phone,g.email,(SELECT group_concat(s.name,', ') FROM student_guardians l JOIN students s ON s.school_id=l.school_id AND s.id=l.student_id WHERE l.school_id=g.school_id AND l.guardian_id=g.id) AS children
   FROM guardians g WHERE g.school_id=? AND (instr(lower(g.name),?)>0 OR (?<>'' AND (instr(g.phone,?)>0 OR instr(COALESCE(g.alt_phone,''),?)>0))) ORDER BY g.name,g.id LIMIT 25`,[school,q,phone,phone,phone]));
 }
 const editGuardian=path.match(/^\/api\/guardians\/([^/]+)$/);
 if(editGuardian&&method==='PATCH'){
  manage();const id=editGuardian[1],b=await readBody();if(!await db.one('SELECT 1 FROM guardians WHERE school_id=? AND id=?',[school,id]))fail(404,'Guardian not found.');
  const g=checked(familyGuardian(b)),children=await db.all('SELECT student_id,is_primary FROM student_guardians WHERE school_id=? AND guardian_id=?',[school,id]);
  await db.batch([op('UPDATE guardians SET name=?,phone=?,alt_phone=?,email=?,updated_at=? WHERE school_id=? AND id=?',g.name,g.phone,g.alt_phone,g.email,now(),school,id),audit('guardian.updated',id),...children.filter(c=>c.is_primary).map(c=>audit('student.guardian_updated',c.student_id))]);
  return ok({ok:true,children:children.length});
 }
 const m=path.match(/^\/api\/students\/([^/]+)\/(record|details|guardians)(?:\/([^/]+))?$/);
 if(!m)return null;
 const [,sid,part,gid]=m,scope=rosterScope(u);
 const s=await db.one('SELECT s.id,s.name,s.admission_no,s.guardian,s.roll,s.status,s.admitted,s.concession,s.class_id,c.grade,c.section FROM students s JOIN classes c ON c.school_id=s.school_id AND c.id=s.class_id WHERE s.school_id=? AND s.id=?'+scope.sql,[school,sid,...scope.args]);
 if(!s)fail(404,'Student not found.');
 if(part==='record'&&!gid&&method==='GET'){
  const guardians=await db.all('SELECT g.id,g.name,g.phone,g.alt_phone,g.email,l.relation,l.is_primary,l.is_emergency FROM student_guardians l JOIN guardians g ON g.school_id=l.school_id AND g.id=l.guardian_id WHERE l.school_id=? AND l.student_id=? ORDER BY l.is_primary DESC,l.is_emergency DESC,g.name',[school,sid]);
  if(u.role==='teacher'){const {guardian,concession,...student}=s;return ok({student,profile:null,guardians:guardians.filter(g=>g.is_emergency).map(({email,...g})=>g),siblings:[]})}
  const profile=admin||home?await db.one('SELECT date_of_birth,gender,address FROM student_profiles WHERE school_id=? AND student_id=?',[school,sid]):null;
  // Families see siblings through their own linked children, never through a shared guardian record.
  const siblings=office?await db.all('SELECT DISTINCT o.id,o.name,o.admission_no,o.status,c.grade,c.section FROM student_guardians a JOIN student_guardians b ON b.school_id=a.school_id AND b.guardian_id=a.guardian_id AND b.student_id<>a.student_id JOIN students o ON o.school_id=b.school_id AND o.id=b.student_id JOIN classes c ON c.school_id=o.school_id AND c.id=o.class_id WHERE a.school_id=? AND a.student_id=? ORDER BY o.name,o.id',[school,sid]):[];
  return ok({student:s,profile,guardians,siblings});
 }
 if(part==='details'&&!gid&&method==='PATCH'){
  manage();const d=checked(familyDetails(await readBody(),s.admitted)),at=now();
  await db.batch([op('INSERT OR IGNORE INTO student_profiles VALUES(?,?,NULL,NULL,NULL,?)',sid,school,at),op('UPDATE student_profiles SET date_of_birth=?,gender=?,address=?,updated_at=? WHERE school_id=? AND student_id=?',d.date_of_birth,d.gender,d.address,at,school,sid),audit('student.details_updated',sid)]);
  return ok({ok:true});
 }
 if(part==='guardians'&&!gid&&method==='POST'){
  manage();const b=await readBody(),relation=familyRelation(b.relation);if(!relation)fail(400,'Choose a valid relation.');
  const links=await db.all('SELECT guardian_id,is_primary FROM student_guardians WHERE school_id=? AND student_id=?',[school,sid]);if(links.length>=6)fail(409,'A student can have up to 6 contacts.');
  let id=b.guardian_id,name,add=[];
  if(id!=null){const g=typeof id==='string'?await db.one('SELECT name FROM guardians WHERE school_id=? AND id=?',[school,id]):null;if(!g)fail(404,'Guardian not found.');name=g.name}
  else{const g=checked(familyGuardian(b)),same=await db.one('SELECT id FROM guardians WHERE school_id=? AND phone=? AND lower(name)=lower(?)',[school,g.phone,g.name]);name=g.name;id=same?.id||uuid();if(!same)add=[op('INSERT INTO guardians VALUES(?,?,?,?,?,?,?)',id,school,g.name,g.phone,g.alt_phone,g.email,now()),audit('guardian.created',id)]}
  if(links.some(l=>l.guardian_id===id))fail(409,'This guardian is already linked to the student.');
  const primary=!links.length||b.is_primary===true;
  await db.batch([...add,...(primary?[op('UPDATE student_guardians SET is_primary=0 WHERE school_id=? AND student_id=? AND is_primary=1',school,sid)]:[]),op('INSERT INTO student_guardians VALUES(?,?,?,?,?,?)',school,sid,id,relation,Number(primary),Number(primary||b.is_emergency===true)),
   op("INSERT INTO audit_changes(school_id,entity,entity_id,field,old_value,new_value) VALUES(?,'student',?,?,NULL,?)",school,sid,'contact '+name,relation),audit('student.guardian_linked',sid)]);
  return ok({id},201);
 }
 if(part==='guardians'&&gid&&['PATCH','DELETE'].includes(method)){
  manage();const link=await db.one('SELECT * FROM student_guardians WHERE school_id=? AND student_id=? AND guardian_id=?',[school,sid,gid]);if(!link)fail(404,'Contact not found.');
  if(method==='DELETE'){
   if(link.is_primary)fail(409,'Make another contact primary before removing this one.');
   await db.batch([op('DELETE FROM student_guardians WHERE school_id=? AND student_id=? AND guardian_id=? AND is_primary=0',school,sid,gid),audit('student.guardian_unlinked',sid)]);return ok({ok:true});
  }
  const b=await readBody(),relation=familyRelation(b.relation??link.relation);if(!relation)fail(400,'Choose a valid relation.');
  if(link.is_primary&&b.is_primary===false)fail(409,'Make another contact primary instead.');
  const primary=!!link.is_primary||b.is_primary===true;
  await db.batch([...(primary&&!link.is_primary?[op('UPDATE student_guardians SET is_primary=0 WHERE school_id=? AND student_id=? AND is_primary=1',school,sid)]:[]),op('UPDATE student_guardians SET relation=?,is_primary=?,is_emergency=? WHERE school_id=? AND student_id=? AND guardian_id=?',relation,Number(primary),Number(primary||(b.is_emergency??!!link.is_emergency)===true),school,sid,gid),audit('student.guardian_link_updated',sid)]);
  return ok({ok:true});
 }
 fail(405,'Unsupported family record action.');
}
// Children linked to one parent account.
async function accountChildren({db,school,id,method,readBody,fail,audit,uuid}){
 const account=await db.one("SELECT id,role,student_id FROM users WHERE school_id=? AND id=?",[school,id]);if(!account)fail(404,'Account not found.');if(account.role!=='parent')fail(400,'Only a parent account can have several children.');
 const list=()=>db.all('SELECT s.id,s.name,s.admission_no,s.status,c.grade,c.section,(s.id=?) AS is_default FROM user_students l JOIN students s ON s.school_id=l.school_id AND s.id=l.student_id JOIN classes c ON c.school_id=s.school_id AND c.id=s.class_id WHERE l.school_id=? AND l.user_id=? ORDER BY is_default DESC,s.name,s.id',[account.student_id,school,id]);
 if(method==='GET')return {children:await list(),suggestions:await db.all(`SELECT DISTINCT o.id,o.name,o.admission_no,c.grade,c.section FROM user_students l JOIN student_guardians a ON a.school_id=l.school_id AND a.student_id=l.student_id JOIN student_guardians b ON b.school_id=a.school_id AND b.guardian_id=a.guardian_id JOIN students o ON o.school_id=b.school_id AND o.id=b.student_id AND o.status='active' JOIN classes c ON c.school_id=o.school_id AND c.id=o.class_id
  WHERE l.school_id=? AND l.user_id=? AND NOT EXISTS(SELECT 1 FROM user_students x WHERE x.school_id=l.school_id AND x.user_id=l.user_id AND x.student_id=o.id) ORDER BY o.name,o.id LIMIT 20`,[school,id])};
 if(method!=='PUT')fail(405,'Unsupported method.');
 const ids=await familyChildIds(db,school,(await readBody()).student_ids,fail),before=(await list()).map(x=>x.id),names=new Map((await db.all('SELECT id,name FROM students WHERE school_id=? AND id IN(SELECT value FROM json_each(?))',[school,JSON.stringify([...ids,...before])])).map(x=>[x.id,x.name]));
 const op=(sql,...args)=>({sql,args}),log=(field,from,to)=>op("INSERT INTO audit_changes(school_id,entity,entity_id,field,old_value,new_value) VALUES(?,'user',?,?,?,?)",school,id,field,from,to);
 await db.batch([...ids.filter(x=>!before.includes(x)).flatMap(x=>[op('INSERT INTO user_students VALUES(?,?,?)',school,id,x),log('child',null,names.get(x))]),op('UPDATE users SET student_id=? WHERE school_id=? AND id=?',ids[0],school,id),
  ...before.filter(x=>!ids.includes(x)).flatMap(x=>[op('DELETE FROM user_students WHERE school_id=? AND user_id=? AND student_id=?',school,id,x),log('child',names.get(x),null)]),audit('account.children_updated',id)]);
 return {children:ids.length};
}
async function familyChildIds(db,school,ids,fail){
 if(!Array.isArray(ids)||!ids.length||ids.length>10||ids.some(x=>typeof x!=='string')||new Set(ids).size!==ids.length)fail(400,'Choose 1–10 different children.');
 const n=await db.one('SELECT COUNT(*) n FROM students WHERE school_id=? AND id IN(SELECT value FROM json_each(?))',[school,JSON.stringify(ids)]);if(n.n!==ids.length)fail(404,'Select students from this school.');return ids;
}
