// Phase 3: student details, shared guardians, bulk import of families, and parents with several children.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as id} from 'node:crypto';
import {start,emptyDatabase,migrate,today,month} from './harness.mjs';
const rec=async(call,who,sid)=>(await call(who,'GET','/api/students/'+sid+'/record'));

test('contacts and details',async t=>{
 const {db,call}=await start();let father;
 await t.test('admission stores details and links a brother or sister automatically',async()=>{
  const base={class_id:'c1',guardian:'Bilal Demo',guardian_phone:'0300 123 4567',relation:'Father',concession:0,admitted:today,date_of_birth:'2018-04-02',gender:'Female',address:'Demo Street 1'};
  const a=await call('admin1','POST','/api/students',{...base,admission_no:'F1',name:'First',roll:'f1'});assert.equal(a.status,201);assert.equal(a.data.linked_family,undefined);
  const b=await call('admin1','POST','/api/students',{...base,admission_no:'F2',name:'Second',roll:'f2',guardian:'bilal demo',guardian_phone:'+92-300-1234567'});assert.equal(b.data.linked_family,'Bilal Demo');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM guardians').get().n,1);
  const r=(await rec(call,'admin1',a.data.id)).data;father=r.guardians[0];assert.equal(father.phone,'+923001234567');assert.equal(father.is_primary,1);assert.equal(r.profile.date_of_birth,'2018-04-02');assert.deepEqual(r.siblings.map(x=>x.name),['Second']);
 });
 await t.test('phone numbers are accepted in the ways people type them, and bad ones are refused',async()=>{
  let n=0;const add=phone=>call('admin1','POST','/api/students/s2/guardians',{name:'Phone '+(++n),phone,relation:'Other'});
  for(const [typed,saved] of [['3211234567','+923211234567'],['0092 321 1234568','+923211234568'],['(042) 3571-2345','+924235712345'],['+971 50 123 4567','+971501234567']]){assert.equal((await add(typed)).status,201,typed);assert.ok(db.prepare('SELECT 1 FROM guardians WHERE phone=?').get(saved),saved)}
  for(const bad of ['12345','3.00123E+09','0300-12345','abc','',null])assert.equal((await add(bad)).status,400,String(bad));
  assert.throws(()=>db.prepare("UPDATE guardians SET phone='0300'").run(),/CHECK/);
 });
 await t.test('one phone or name change reaches every child and the log',async()=>{
  assert.equal((await call('admin1','PATCH','/api/guardians/'+father.id,{name:'Bilal Ahmed Demo',phone:'0301 7654321'})).data.children,2);
  const kids=db.prepare("SELECT id,guardian FROM students WHERE admission_no IN('F1','F2')").all();assert.ok(kids.every(k=>k.guardian==='Bilal Ahmed Demo'));
  const log=(await call('admin1','GET','/api/audit')).data;assert.deepEqual(log.find(x=>x.event==='guardian.updated').changes.map(c=>c.field),['name','phone']);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM audit_changes WHERE audit_id IS NULL').get().n,0,'every change belongs to a logged action');
 });
 await t.test('there is always exactly one primary contact',async()=>{
  const g=(await rec(call,'admin1','s2')).data.guardians;assert.equal(g.filter(x=>x.is_primary).length,1);
  const first=g.find(x=>x.is_primary),other=g.find(x=>!x.is_primary),url='/api/students/s2/guardians/';
  assert.equal((await call('admin1','DELETE',url+first.id)).status,409);
  assert.equal((await call('admin1','PATCH',url+other.id,{is_primary:true})).status,200);
  assert.equal(db.prepare("SELECT guardian FROM students WHERE id='s2'").get().guardian,other.name);
  assert.equal((await call('admin1','DELETE',url+first.id)).status,200);
  assert.equal((await call('admin1','PATCH','/api/students/s2',{name:'Student 2',guardian:'Someone else',roll:'2',concession:0})).status,409);
 });
 await t.test('details are validated and logged',async()=>{
  for(const bad of [{date_of_birth:'2026-02-30'},{date_of_birth:today},{date_of_birth:'1950-01-01'},{gender:'x'},{address:'a'}])assert.equal((await call('admin1','PATCH','/api/students/s3/details',bad)).status,400,JSON.stringify(bad));
  assert.equal((await call('admin1','PATCH','/api/students/s3/details',{date_of_birth:'2017-01-05',gender:'male',address:'Demo Road 5'})).status,200);
  assert.deepEqual((await call('admin1','GET','/api/audit')).data.find(x=>x.event==='student.details_updated').changes.map(c=>c.to),['2017-01-05','Male','Demo Road 5']);
 });
 await t.test('the office can search by phone and list students without one',async()=>{
  const q=await call('accountant','GET','/api/students?view=directory&paged=1&q=0301%207654321');assert.deepEqual(q.data.rows.map(x=>x.name).sort(),['First','Second']);assert.equal(q.data.rows[0].guardian_phone,'+923017654321');
  const m=await call('admin1','GET','/api/students?view=directory&paged=1&contact=missing');assert.equal(m.data.total,11);assert.ok(m.data.rows.every(x=>!x.has_contact));
  assert.equal((await call('accountant','GET','/api/guardians?q=bilal')).data[0].children.split(', ').length,2);
 });
 await t.test('each role sees only what it needs',async()=>{
  await call('admin1','POST','/api/students/s0/guardians',{name:'Mother Demo',phone:'03331234567',email:'m@demo.invalid',relation:'Mother'});await call('admin1','POST','/api/students/s0/guardians',{name:'Uncle Demo',phone:'03339999999',relation:'Uncle or aunt'});await call('admin1','PATCH','/api/students/s0/details',{address:'Private address'});
  const teacher=(await rec(call,'teacher','s0')).data;assert.deepEqual(teacher.guardians.map(x=>x.name),['Mother Demo']);assert.equal(teacher.profile,null);assert.ok(!JSON.stringify(teacher).includes('Private address')&&!JSON.stringify(teacher).includes('m@demo'));
  const money=(await rec(call,'accountant','s0')).data;assert.equal(money.profile,null);assert.equal(money.guardians.length,2);
  assert.equal((await rec(call,'teacher','s1')).status,404,'another class');assert.equal((await rec(call,'parent','s2')).status,404);assert.equal((await rec(call,'foreign','s0')).status,404);
  assert.ok(!('guardian_phone' in (await call('teacher','GET','/api/students?view=directory&paged=1')).data.rows[0]));
  assert.equal((await call('teacher','GET','/api/guardians?q=mother')).status,403);assert.equal((await call('parent','GET','/api/guardians?q=mother')).status,403);
  for(const who of ['accountant','teacher','parent'])assert.equal((await call(who,'POST','/api/students/s0/guardians',{name:'X',phone:'03001112223'})).status,403,who);
  assert.equal((await call('foreign','PATCH','/api/guardians/'+father.id,{name:'X',phone:'03001112223'})).status,404);
  assert.equal((await call('admin1','POST','/api/students/s0/guardians',{guardian_id:'nope'})).status,404);
 });
});

test('bulk import builds families',async()=>{
 const {db,call}=await start();
 await call('admin1','POST','/api/students/s0/guardians',{name:'Known Parent',phone:'03005550001',relation:'Father'});
 const row=(n,x={})=>({admission_no:'I'+n,name:'Import '+n,guardian:'New Parent',grade:'Grade 1',section:'A',roll:'i'+n,concession:'0',admitted:today,guardian_phone:'3005550002',relation:'mother',date_of_birth:'2019-01-01',gender:'female',address:'Demo area',...x});
 const bad=await call('admin1','POST','/api/admin/batches/validate',{kind:'admissions',rows:[row(1,{guardian_phone:'3.0055E+09'}),row(2,{gender:'?'}),row(3,{relation:'boss'})]});assert.equal(bad.data.valid,false);assert.equal(bad.data.errors.length,3);
 const body={kind:'admissions',rows:[row(1),row(2),row(3,{guardian:'known parent',guardian_phone:'0300-5550001'}),row(4,{guardian_phone:'',relation:'',date_of_birth:'',gender:'',address:''})]};
 const v=await call('admin1','POST','/api/admin/batches/validate',body);assert.equal(v.data.valid,true,JSON.stringify(v.data.errors));assert.deepEqual(v.data.summary,{admit:4,'joined to an existing family':2,'without a contact number':1});
 assert.equal((await call('admin1','POST','/api/admin/batches/commit',{...body,token:v.data.token})).status,201);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM guardians').get().n,2);assert.equal(db.prepare("SELECT COUNT(*) n FROM student_guardians l JOIN guardians g ON g.id=l.guardian_id WHERE g.name='New Parent'").get().n,2);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM student_profiles WHERE gender='Female'").get().n,3);
 // The older eight-column file still works.
 const old={kind:'admissions',rows:[{admission_no:'O1',name:'Old',guardian:'G',grade:'Grade 1',section:'A',roll:'o1',concession:0,admitted:today}]},o=await call('admin1','POST','/api/admin/batches/validate',old);
 assert.equal((await call('admin1','POST','/api/admin/batches/commit',{...old,token:o.data.token})).status,201);
});

test('one parent account with three children',async t=>{
 const {db,call}=await start();const as=(child,method,path,body)=>call('parent',method,path,body,{child});
 await call('accountant','POST','/api/challans/generate',{month,due_date:month+'-28'});
 await t.test('an administrator links the children, using family contacts as suggestions',async()=>{
  const g=(await call('admin1','POST','/api/students/s0/guardians',{name:'Demo Father',phone:'03001112222',relation:'Father'})).data.id;await call('admin1','POST','/api/students/s1/guardians',{guardian_id:g,relation:'Father'});
  const before=(await call('admin1','GET','/api/admin/accounts/parent/children')).data;assert.deepEqual(before.suggestions.map(x=>x.id),['s1']);
  assert.equal((await as('s1','GET','/api/students')).status,403,'not linked yet');
  assert.equal((await call('admin1','PUT','/api/admin/accounts/parent/children',{student_ids:['s0','s1','s2']})).data.children,3);
  for(const [who,ids,status] of [['admin1',['xs'],404],['admin1',[],400],['admin1',['s0','s0'],400],['accountant',['s0'],403],['foreign',['xs'],404]])assert.equal((await call(who,'PUT','/api/admin/accounts/parent/children',{student_ids:ids})).status,status);
  assert.equal((await call('admin1','PUT','/api/admin/accounts/teacher/children',{student_ids:['s0']})).status,400);
 });
 await t.test('the parent sees all three, and each request stays on one child',async()=>{
  assert.deepEqual((await call('parent','GET','/api/me')).data.children.map(x=>x.id),['s0','s1','s2']);
  const all=(await call('parent','GET','/api/family')).data;assert.equal(all.length,3);assert.ok(all.every(x=>x.outstanding===5000));
  for(const s of ['s0','s1','s2']){assert.deepEqual((await as(s,'GET','/api/students')).data.map(x=>x.id),[s]);assert.deepEqual((await as(s,'GET','/api/challans?month='+month)).data.map(x=>x.student_id),[s]);assert.deepEqual((await as(s,'GET','/api/attendance')).data.map(x=>x.id),[s])}
  for(const s of ['s3','xs','nope'])assert.equal((await as(s,'GET','/api/students')).status,403,s);
  assert.deepEqual((await call('admin1','GET','/api/students?view=directory&paged=1',undefined,{child:'s1'})).data.total,12,'the header means nothing for staff');
 });
 await t.test('a message about the second child arrives and names that child',async()=>{
  const m=(await call('admin1','POST','/api/comms/messages',{request_id:id(),kind:'notice',audience:'guardian',class_id:'c2',student_id:'s1',title:'Bring your books',body:'Please send the science book tomorrow.',ack_required:false})).data;assert.ok(m.id,JSON.stringify(m));
  assert.equal((await call('admin2','POST','/api/comms/messages/'+m.id+'/decision',{decision:'published',reason:'Checked'})).status,201);
  const inbox=(await call('parent','GET','/api/comms?tab=inbox')).data.messages;assert.equal(inbox.length,1);assert.equal(inbox[0].about,'Student 1');
 });
 await t.test('a notice to all families arrives once',async()=>{
  const m=(await call('admin1','POST','/api/comms/messages',{request_id:id(),kind:'notice',audience:'families',title:'School closed',body:'School is closed tomorrow.',ack_required:false})).data;
  assert.equal((await call('admin2','POST','/api/comms/messages/'+m.id+'/decision',{decision:'published',reason:'Checked'})).status,201);assert.equal(db.prepare('SELECT COUNT(*) n FROM comm_recipients WHERE message_id=?').get(m.id).n,1);
 });
 await t.test('a question can be sent about any linked child',async()=>{
  const ask=s=>as(s,'POST','/api/comms/cases',{request_id:id(),topic:'Academic',subject:'Homework help',body:'Which chapter is due?'});
  assert.equal((await ask('s2')).status,201);assert.equal(db.prepare('SELECT student_id s FROM comm_cases').get().s,'s2');assert.equal((await ask('s3')).status,403);
 });
 await t.test('removing a child stops access at once',async()=>{
  assert.equal((await call('admin1','PUT','/api/admin/accounts/parent/children',{student_ids:['s1']})).status,200);
  assert.equal((await as('s0','GET','/api/students')).status,403);assert.deepEqual((await call('parent','GET','/api/students')).data.map(x=>x.id),['s1']);
  const log=(await call('admin1','GET','/api/audit')).data.find(x=>x.event==='account.children_updated');assert.equal(log.changes.length,2);
  assert.throws(()=>db.exec("DELETE FROM user_students WHERE user_id='parent'"),/default child/);assert.throws(()=>db.exec("INSERT INTO user_students VALUES('S1','teacher','s1')"),/only a parent/);
 });
 await t.test('a new parent account can start with several children',async()=>{
  const r=await call('admin1','POST','/api/admin/accounts',{role:'parent',email:'p2@demo.invalid',name:'P2',student_ids:['s4','s5']});assert.equal(r.status,201);assert.equal(db.prepare('SELECT COUNT(*) n FROM user_students WHERE user_id=?').get(r.data.id).n,2);
 });
});

test('the migration keeps family accounts working',()=>{
 const db=emptyDatabase(2);
 db.exec("INSERT INTO schools VALUES('A','A','M','2026–27',1);INSERT INTO classes VALUES('k','A','Grade 1','A','R',30,5000);INSERT INTO students VALUES('p','A','k','1','P','Old Name','1','active',0,'2026-01-01');INSERT INTO users VALUES('u','A','u@demo.invalid','U','parent','h','p',1)");
 migrate(db,3);assert.deepEqual({...db.prepare('SELECT user_id,student_id FROM user_students').get()},{user_id:'u',student_id:'p'});assert.equal(db.prepare('SELECT guardian g FROM students').get().g,'Old Name');assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
});
