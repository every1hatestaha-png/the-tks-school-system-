// Student ID cards, and leaving and character certificates.
const certificateNumber=c=>(c.kind==='leaving'?'LC':'CC')+'-'+c.year+'-'+String(c.serial).padStart(4,'0');
const certificateRow=c=>({id:c.id,student_id:c.student_id,kind:c.kind,number:certificateNumber(c),issued_on:c.issued_on,details:JSON.parse(c.details),made_by:c.made_by,cancelled_at:c.cancelled_at,cancel_reason:c.cancel_reason});
const certificateSelect='SELECT x.*,m.name AS made_by FROM student_certificates x JOIN users m ON m.school_id=x.school_id AND m.id=x.created_by WHERE x.school_id=?';
/** @param {{db:any,u:any,path:string,method:string,params:URLSearchParams,readBody:()=>Promise<any>,fail:any,uuid:()=>string,now:()=>string,challansOf:(id:string)=>Promise<any[]>}} input */
async function cardsApi({db,u,path,method,params,readBody,fail,uuid,now,challansOf}){
 const photo=path.match(/^\/api\/students\/([^/]+)\/photo$/),make=path.match(/^\/api\/students\/([^/]+)\/certificate$/),cancel=path.match(/^\/api\/certificates\/([^/]+)\/cancel$/);
 if(!photo&&!make&&!cancel&&!['/api/student-cards','/api/certificates'].includes(path))return null;
 const school=u.school_id,today=currentDay(),ok=(data,status=200)=>({status,data}),op=(sql,...args)=>({sql,args}),audit=(event,id)=>op('INSERT INTO audit VALUES(?,?,?,?,?,?)',uuid(),school,u.id,event,id,now());
 if(!['admin','accountant'].includes(u.role))fail(403,'This page is for the school office.');
 const adminOnly=()=>{if(u.role!=='admin')fail(403,'Only the administrator can do this.')};
 const text=(v,label,min,max)=>{const t=typeof v==='string'?v.trim().replace(/\s+/g,' '):'';if(t.length<min||t.length>max)fail(400,label+(t.length>max?' is too long.':' is needed.'));return t};
 const day=(v,label)=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||isNaN(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)fail(400,label+': choose a date.');return v};

 if(path==='/api/student-cards'&&method==='GET'){
  const cls=params.get('class_id'),one=params.get('student_id');if(!cls===!one)fail(400,'Choose a class or a student.');
  return ok(await db.all(`SELECT s.id,s.name,s.guardian,s.admission_no,s.roll,s.status,c.grade,c.section,p.date_of_birth,p.address,f.image AS photo,
    (SELECT g.phone FROM student_guardians l JOIN guardians g ON g.school_id=l.school_id AND g.id=l.guardian_id WHERE l.school_id=s.school_id AND l.student_id=s.id ORDER BY l.is_emergency DESC,l.is_primary DESC,g.name LIMIT 1) AS phone
   FROM students s JOIN classes c ON c.school_id=s.school_id AND c.id=s.class_id LEFT JOIN student_profiles p ON p.school_id=s.school_id AND p.student_id=s.id LEFT JOIN student_photos f ON f.school_id=s.school_id AND f.student_id=s.id
   WHERE s.school_id=? AND `+(one?'s.id=?':"s.class_id=? AND s.status='active'")+' ORDER BY CAST(s.roll AS INTEGER),s.roll LIMIT 300',[school,one||cls]));
 }
 if(path==='/api/certificates'&&method==='GET'){
  const offset=Number(params.get('offset')||0);if(!Number.isInteger(offset)||offset<0||offset>1e6)fail(400,'Invalid page.');
  const rows=await db.all(certificateSelect+' ORDER BY x.created_at DESC,x.id LIMIT 51 OFFSET ?',[school,offset]);
  return ok({rows:rows.slice(0,50).map(certificateRow),offset,more:rows.length>50});
 }
 const pupil=async id=>{const s=await db.one('SELECT s.*,c.grade,c.section FROM students s JOIN classes c ON c.school_id=s.school_id AND c.id=s.class_id WHERE s.school_id=? AND s.id=?',[school,id]);if(!s)fail(404,'Student not found.');return s};

 if(photo&&method==='POST'){
  adminOnly();const s=await pupil(photo[1]),{image}=await readBody();
  if(image===null){await db.batch([op('DELETE FROM student_photos WHERE school_id=? AND student_id=?',school,s.id),audit('student.photo_removed',s.id)]);return ok({ok:true})}
  if(typeof image!=='string'||image.length<200||image.length>90000||!/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(image))fail(400,'This photo cannot be used. Choose another one.');
  await db.batch([op('INSERT INTO student_photos VALUES(?,?,?,?) ON CONFLICT(student_id) DO UPDATE SET image=excluded.image,updated_at=excluded.updated_at',s.id,school,image,now()),audit('student.photo_saved',s.id)]);
  return ok({ok:true},201);
 }
 if(make&&method==='POST'){
  adminOnly();const s=await pupil(make[1]),b=await readBody(),kind=b.kind,id=typeof b.request_id==='string'?b.request_id.toLowerCase():'';
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id))fail(400,'Invalid request.');
  const read=async()=>{const r=await db.one(certificateSelect+' AND x.id=?',[school,id]);return r?certificateRow(r):null};
  const before=await read();if(before){if(before.student_id!==s.id||before.kind!==kind)fail(409,'This request was already used.');return ok(before)}
  if(!['leaving','character'].includes(kind))fail(400,'Choose the certificate.');
  if(!['Excellent','Very good','Good','Satisfactory'].includes(b.conduct))fail(400,'Choose the conduct.');
  if(kind==='leaving'&&s.status!=='inactive')fail(409,'Mark that the student has left first.');
  if(await db.one('SELECT 1 FROM student_certificates WHERE school_id=? AND student_id=? AND kind=? AND cancelled_at IS NULL',[school,s.id,kind]))fail(409,'This student already has this certificate. Print it again, or cancel it first.');
  const [profile,father,moves,bills,info]=await Promise.all([db.one('SELECT date_of_birth,gender FROM student_profiles WHERE school_id=? AND student_id=?',[school,s.id]),
   db.one("SELECT g.name,l.relation FROM student_guardians l JOIN guardians g ON g.school_id=l.school_id AND g.id=l.guardian_id WHERE l.school_id=? AND l.student_id=? ORDER BY l.relation='Father' DESC,l.relation='Mother' DESC,l.is_primary DESC LIMIT 1",[school,s.id]),
   db.all('SELECT e.kind,e.effective_on,f.grade,f.section FROM student_lifecycle_events e JOIN classes f ON f.school_id=e.school_id AND f.id=e.from_class_id WHERE e.school_id=? AND e.student_id=? ORDER BY e.effective_on',[school,s.id]),challansOf(s.id),db.one('SELECT name,campus,session FROM schools WHERE id=?',[school])]);
  // The birthday and girl or boy are asked for only when they are missing, and then kept in the student's record.
  const born=profile?.date_of_birth||(b.date_of_birth?day(b.date_of_birth,'Birthday'):null),gender=profile?.gender||(['Female','Male'].includes(b.gender)?b.gender:null);
  if(born&&born>=s.admitted)fail(400,'The birthday must be before the day the student joined.');
  if(kind==='leaving'&&!born)fail(400,'Birthday: choose a date.');
  const left=s.status==='inactive'?day(b.left_on,'Last day at school'):null;if(left&&(left<s.admitted||left>today))fail(400,'The last day at school must be between '+s.admitted+' and today.');
  const details={name:s.name,guardian:father?.name||s.guardian,relation:father?.relation||null,gender,date_of_birth:born,admission_no:s.admission_no,roll:s.roll,admitted:s.admitted,joined_class:(moves[0]||s).grade,class:s.grade+' '+s.section,left_on:left,conduct:b.conduct,
   reason:kind==='leaving'?text(b.reason,'Reason for leaving',3,200):null,remarks:b.remarks?text(b.remarks,'Remarks',1,200):null,owed:kind==='leaving'?bills.reduce((n,c)=>n+c.balance,0):null,school:info.name,campus:info.campus,session:info.session};
  const at=now(),year=today.slice(0,4);
  await db.batch([...(born!==(profile?.date_of_birth||null)||gender!==(profile?.gender||null)?[op('INSERT OR IGNORE INTO student_profiles VALUES(?,?,NULL,NULL,NULL,?)',s.id,school,at),op('UPDATE student_profiles SET date_of_birth=COALESCE(date_of_birth,?),gender=COALESCE(gender,?),updated_at=? WHERE school_id=? AND student_id=?',born,gender,at,school,s.id)]:[]),
   op('INSERT INTO student_certificates(id,school_id,student_id,kind,year,serial,issued_on,details,created_by,created_at) SELECT ?1,?2,?3,?4,?5,COALESCE(MAX(serial),0)+1,?6,?7,?8,?9 FROM student_certificates WHERE school_id=?2 AND kind=?4 AND year=?5',id,school,s.id,kind,year,today,JSON.stringify(details),u.id,at),audit('student.'+kind+'_certificate',s.id)]);
  return ok(await read(),201);
 }
 if(cancel&&method==='POST'){
  adminOnly();const c=await db.one('SELECT * FROM student_certificates WHERE school_id=? AND id=?',[school,cancel[1]]);if(!c)fail(404,'Certificate not found.');
  const reason=text((await readBody()).reason,'Reason',3,200);if(c.cancelled_at)fail(409,'This certificate is already cancelled.');
  await db.batch([op('UPDATE student_certificates SET cancelled_at=?,cancelled_by=?,cancel_reason=? WHERE school_id=? AND id=? AND cancelled_at IS NULL',now(),u.id,reason,school,c.id),audit('student.certificate_cancelled',c.student_id)]);
  return ok({ok:true});
 }
 return null;
}
