import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { openDb } from '../src/db.mjs';
import { seedDemo } from '../src/seed.mjs';
import { createServer } from '../src/server.mjs';
import { hashPassword } from '../src/security.mjs';

test('authenticated SQL-backed ERP workflows',async t=>{
 const db=openDb(':memory:'),password='temporary-synthetic-test-password';
 seedDemo(db,password);
 db.prepare('INSERT INTO schools VALUES(?,?,?,?,1)').run('other-school','Other Demo School','Demo','2026–27');
 db.prepare('INSERT INTO classes VALUES(?,?,?,?,?,?,?)').run('other-class','other-school','Grade 1','A','Room 1',30,5000);
 db.prepare('INSERT INTO students VALUES(?,?,?,?,?,?,?,?,?,?)').run('foreign-student','other-school','other-class','X-1','Synthetic foreign student','Synthetic guardian','1','active',0,'2026-08-01');
 db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?,1)').run('foreign-admin','other-school','foreign@demo.invalid','Foreign demo admin','admin',hashPassword(password),null);
 const server=createServer({db});server.listen(0,'127.0.0.1');await once(server,'listening');
 const url='http://127.0.0.1:'+server.address().port;
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));db.close()});
 async function req(path,{method='GET',body,cookie,origin}={}){const res=await fetch(url+path,{method,headers:{...(body!==undefined?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{}),...(origin?{origin}:{})},body:body===undefined?undefined:JSON.stringify(body)});return {status:res.status,data:await res.json(),cookie:res.headers.get('set-cookie')?.split(';')[0]}}
 async function login(role){const r=await req('/api/login',{method:'POST',body:{email:role+'@demo.invalid',password}});assert.equal(r.status,200);assert.ok(r.cookie);return r.cookie}
 await t.test('rejects anonymous access and invalid password',async()=>{assert.equal((await req('/api/students')).status,401);assert.equal((await req('/api/login',{method:'POST',body:{email:'admin@demo.invalid',password:'not-the-password'}})).status,401)});
 const admin=await login('admin'),accountant=await login('accountant'),teacher=await login('teacher'),parent=await login('parent'),student=await login('student'),foreign=await login('foreign');
 await t.test('school isolation and role visibility',async()=>{const a=await req('/api/students',{cookie:admin}),f=await req('/api/students',{cookie:foreign}),p=await req('/api/students',{cookie:parent}),s=await req('/api/students',{cookie:student}),tr=await req('/api/students',{cookie:teacher});assert.ok(a.data.length>80);assert.equal(f.data.length,1);assert.equal(p.data.length,1);assert.equal(s.data[0].id,p.data[0].id);assert.equal(tr.data.length,6);assert.ok(!('concession' in tr.data[0]));assert.ok(!a.data.some(x=>x.id==='foreign-student'));assert.equal((await req('/api/challans',{cookie:teacher})).status,403)});
 await t.test('create section, enrollment and reject duplicate roll / cross tenant',async()=>{let r=await req('/api/classes',{method:'POST',cookie:admin,body:{grade:'Grade 11',section:'A',room:'Lab 1',capacity:5,monthly_fee:8500}});assert.equal(r.status,201);let classId=r.data.id;const b={class_id:classId,admission_no:'SYNTH-NEW',name:'Synthetic new pupil',guardian:'Synthetic guardian',roll:'1',concession:500,admitted:'2026-12-23'};assert.equal((await req('/api/students',{method:'POST',cookie:admin,body:b})).status,201);assert.equal((await req('/api/students',{method:'POST',cookie:admin,body:{...b,admission_no:'SYNTH-OTHER'}})).status,409);assert.equal((await req('/api/students',{method:'POST',cookie:admin,body:{...b,class_id:'other-class'}})).status,404);assert.equal((await req('/api/classes',{method:'POST',cookie:parent,body:{}})).status,403)});
 await t.test('class-wise challan generation idempotency and payments',async()=>{const b={class_id:'cl-9A',month:'2027-01',due_date:'2027-01-10'};let r=await req('/api/challans/generate',{method:'POST',cookie:accountant,body:b});assert.equal(r.status,201);assert.equal(r.data.created,6);r=await req('/api/challans/generate',{method:'POST',cookie:accountant,body:b});assert.equal(r.data.created,0);assert.equal(r.data.skipped,6);let pc=(await req('/api/challans?month=2027-01',{cookie:parent})).data;assert.equal(pc.length,1);const ch=pc[0],payment={amount:300,paid_on:'2027-01-04',method:'Cash',reference:'demo'};assert.equal((await req('/api/challans/'+ch.id+'/payments',{method:'POST',cookie:parent,body:payment})).status,403);assert.equal((await req('/api/challans/'+ch.id+'/payments',{method:'POST',cookie:accountant,body:payment})).status,201);const fresh=(await req('/api/challans?month=2027-01',{cookie:parent})).data[0];assert.equal(fresh.paid,300);assert.equal(fresh.balance,ch.total-300);assert.equal((await req('/api/challans/'+ch.id+'/payments',{method:'POST',cookie:accountant,body:{...payment,amount:ch.total}})).status,409);assert.equal((await req('/api/challans/'+ch.id+'/payments',{cookie:foreign})).status,404)});
 await t.test('fee office reports, class settings and editable student concessions',async()=>{
  const p=(await req('/api/students',{cookie:parent})).data[0],old=(await req('/api/challans?month=2027-01',{cookie:parent})).data[0],c=(await req('/api/classes',{cookie:admin})).data.find(x=>x.id===p.class_id);
  const update={name:'Synthetic updated pupil',guardian:'Synthetic updated guardian',roll:p.roll,concession:750};
  assert.equal((await req('/api/students/'+p.id,{method:'PATCH',body:update,cookie:accountant})).status,403);
  assert.equal((await req('/api/students/foreign-student',{method:'PATCH',body:update,cookie:admin})).status,404);
  assert.equal((await req('/api/students/'+p.id,{method:'PATCH',body:{...update,concession:c.monthly_fee+1},cookie:admin})).status,400);
  assert.equal((await req('/api/students/'+p.id,{method:'PATCH',body:update,cookie:admin})).status,200);
  assert.equal((await req('/api/students',{cookie:parent})).data[0].concession,750);
  assert.equal((await req('/api/classes/'+c.id,{method:'PATCH',body:{room:c.room,capacity:1,monthly_fee:9000},cookie:admin})).status,409);
  assert.equal((await req('/api/classes/'+c.id,{method:'PATCH',body:{room:'Updated room',capacity:c.capacity,monthly_fee:9000},cookie:admin})).status,200);
  assert.equal((await req('/api/challans?month=2027-01',{cookie:parent})).data[0].total,old.total);
  const feb={class_id:c.id,month:'2027-02',due_date:'2027-02-10'};
  assert.equal((await req('/api/challans/generate',{method:'POST',cookie:accountant,body:feb})).status,201);
  const updated=(await req('/api/challans?month=2027-02',{cookie:parent})).data[0];assert.equal(updated.gross,9000);assert.equal(updated.concession,750);
  const r=await req('/api/fees/arrears?through=2027-01&class_id='+c.id,{cookie:accountant});assert.equal(r.status,200);assert.ok(r.data.some(x=>x.id===old.id));assert.ok(r.data.every(x=>x.month<='2027-01'&&x.balance>0&&x.class_id===c.id));
  const pay={amount:100,paid_on:'2027-02-03',method:'Bank transfer',reference:'synthetic'};
  assert.equal((await req('/api/challans/'+old.id+'/payments',{method:'POST',body:pay,cookie:accountant})).status,201);
  const col=await req('/api/fees/collections?month=2027-02',{cookie:accountant});assert.equal(col.status,200);assert.ok(col.data.some(x=>x.challan_id===old.id&&x.month==='2027-01'&&x.amount===100&&x.method==='Bank transfer'));
  assert.equal((await req('/api/fees/collections?month=2027-02',{cookie:parent})).status,403);assert.equal((await req('/api/fees/arrears?through=2027-01',{cookie:teacher})).status,403);
  assert.equal((await req('/api/fees/collections?month=2027-02',{cookie:foreign})).data.length,0);
  assert.equal((await req('/api/challans?student_id=foreign-student',{cookie:parent})).data.length,0);
 });
 await t.test('teacher attendance visible to parent; outside class rejected',async()=>{const p=(await req('/api/students',{cookie:parent})).data[0];let r=await req('/api/attendance',{method:'POST',cookie:teacher,body:{date:'2027-01-04',entries:[{student_id:p.id,status:'Late'}]}});assert.equal(r.status,200);assert.equal((await req('/api/attendance?date=2027-01-04',{cookie:parent})).data[0].status,'Late');assert.equal((await req('/api/attendance',{method:'POST',cookie:teacher,body:{date:'2027-01-04',entries:[{student_id:'foreign-student',status:'Present'}]}})).status,404)});
 await t.test('draft assessments private, complete marks required, published marks locked',async()=>{let r=await req('/api/exams',{method:'POST',cookie:teacher,body:{name:'Demo unit test',term:'Term 2',class_id:'cl-9A',date:'2027-01-04',subjects:[{name:'Math',total:50}]}});assert.equal(r.status,201);const id=r.data.id;assert.equal((await req('/api/exams/'+id,{cookie:parent})).status,404);assert.equal((await req('/api/exams/'+id+'/publish',{method:'POST',cookie:teacher,body:{}})).status,409);const d=(await req('/api/exams/'+id,{cookie:teacher})).data;let entries=d.students.map(s=>({student_id:s.id,subject_id:d.subjects[0].id,obtained:44}));assert.equal((await req('/api/exams/'+id+'/marks',{method:'POST',cookie:teacher,body:{entries:[{...entries[0],obtained:51}]}})).status,400);assert.equal((await req('/api/exams/'+id+'/marks',{method:'POST',cookie:teacher,body:{entries}})).status,200);assert.equal((await req('/api/exams/'+id+'/publish',{method:'POST',cookie:teacher,body:{}})).status,200);let parentResult=(await req('/api/exams/'+id,{cookie:parent})).data;assert.equal(parentResult.marks.length,1);assert.equal(parentResult.marks[0].obtained,44);assert.equal((await req('/api/exams/'+id+'/marks',{method:'POST',cookie:teacher,body:{entries}})).status,409)});
 await t.test('CSRF origin guard, logout and audit restrictions',async()=>{assert.equal((await req('/api/classes',{method:'POST',cookie:admin,origin:'https://other.example',body:{}})).status,403);assert.ok((await req('/api/audit',{cookie:admin})).data.length>3);assert.equal((await req('/api/audit',{cookie:teacher})).status,403);assert.equal((await req('/api/logout',{method:'POST',cookie:student})).status,200);assert.equal((await req('/api/me',{cookie:student})).status,401)});
});
