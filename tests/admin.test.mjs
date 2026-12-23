import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import {openDb} from '../src/db.mjs';
import {seedDemo} from '../src/seed.mjs';
import {createServer} from '../src/server.mjs';
import {schoolDay} from '../src/admin.mjs';

test('administration lifecycle acceptance: historical records, safeguards, staff and reports',async t=>{
 const db=openDb(':memory:'),password='synthetic-test-password-only';
 seedDemo(db,password);
 const today=schoolDay(),yesterday=new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
 const server=createServer({db});server.listen(0,'127.0.0.1');await once(server,'listening');
 const url='http://127.0.0.1:'+server.address().port;
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));db.close()});
 const cookies={};
 async function req(path,role='admin',method='GET',body,expected=200){
  const r=await fetch(url+'/api'+path,{method,headers:{...(body!==undefined?{'content-type':'application/json'}:{}),...(cookies[role]?{cookie:cookies[role]}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  const data=await r.json();assert.equal(r.status,expected,JSON.stringify(data));if(r.headers.has('set-cookie'))cookies[role]=r.headers.get('set-cookie').split(';')[0];return data;
 }
 for(const role of ['admin','teacher','parent','accountant'])await req('/login',role,'POST',{email:role+'@demo.invalid',password});
 const student=(await req('/students','parent'))[0],oldClass=student.class_id;
 await t.test('permission and admission constraints',async()=>{
  await req('/students/'+student.id+'/lifecycle','parent','GET',undefined,403);
  await req('/students/'+student.id+'/lifecycle','teacher','POST',{},403);
  await req('/staff','accountant','GET',undefined,403);
  await req('/admin/enrollment-report','teacher','GET',undefined,403);
  const cls=await req('/classes','admin','POST',{grade:'QA section',section:'A',room:'QA room',capacity:1,monthly_fee:500},201);
  const b={class_id:cls.id,admission_no:'QA-ADM',name:'Demo QA',guardian:'Demo Guardian',roll:'1',concession:0,admitted:today};
  const future=new Date(Date.parse(today)+86400000).toISOString().slice(0,10);
  await req('/students','admin','POST',{...b,admitted:future},400);
  const admit=body=>fetch(url+'/api/students',{method:'POST',headers:{'content-type':'application/json',cookie:cookies.admin},body:JSON.stringify(body)});
  const attempts=await Promise.all([admit(b),admit({...b,admission_no:'QA-ADM2',roll:'2'})]);
  assert.deepEqual(attempts.map(a=>a.status).sort(),[201,409]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM students WHERE class_id=?').get(cls.id).n,1);
  const e=(await req('/admin/enrollment-report')).find(c=>c.id===cls.id);assert.equal(e.active,1);assert.equal(e.capacity,1);
 });
 await t.test('class transition protects posted records, historic exams, attendance and issued challans',async()=>{
  const currentInvoice=(await req('/challans?month=2026-12','parent'))[0],priorResult=await req('/exams/ex-demo','parent');
  const movement={kind:'transfer',class_id:'cl-9B',roll:'99',reason:'Synthetic class transfer'};
  // Explicit synthetic fixture: create a current-day attendance record, then move its test date back.
  db.prepare('UPDATE attendance SET day=? WHERE student_id=?').run(today,student.id);
  await req('/students/'+student.id+'/lifecycle','admin','POST',movement,409);
  db.prepare('UPDATE attendance SET day=? WHERE student_id=?').run(yesterday,student.id);
  await req('/students/'+student.id+'/lifecycle','admin','POST',{...movement,roll:'01'},409);
  await req('/students/'+student.id+'/lifecycle','admin','POST',{...movement,class_id:'not-a-class'},404);
  await req('/students/'+student.id+'/lifecycle','admin','POST',movement);
  const changed=(await req('/students','parent'))[0];assert.equal(changed.class_id,movement.class_id);
  const history=await req('/students/'+student.id+'/lifecycle');assert.equal(history.events.length,1);assert.equal(history.events[0].from_class_id,oldClass);
  assert.equal(history.events[0].to_class_id,movement.class_id);assert.equal(history.admission.class_id,oldClass);
  assert.deepEqual((await req('/exams/ex-demo','parent')).marks,priorResult.marks);
  assert.ok((await req('/exams','parent')).some(x=>x.id==='ex-demo'));
  assert.ok((await req('/exams/ex-demo','teacher')).students.some(x=>x.id===student.id));
  assert.deepEqual((await req('/challans?month=2026-12','parent'))[0],currentInvoice);
  const historic=(await req('/attendance?date='+yesterday,'teacher')).find(x=>x.id===student.id);assert.equal(historic.class_id,oldClass);assert.ok(historic.status);
  assert.equal((await req('/attendance?date='+today,'teacher')).some(x=>x.id===student.id),false);
  await req('/attendance','teacher','POST',{date:today,entries:[{student_id:student.id,status:'Present'}]},404);
  await req('/students/'+student.id+'/lifecycle','admin','POST',{kind:'withdrawal',reason:'Synthetic test'},409);
 });
 await t.test('withdrawal, reactivation, promotion, audit history and no removal of invoice',async()=>{
  const all=await req('/students'),s=all.find(x=>x.class_id==='cl-2A'),r=all.find(x=>x.class_id==='cl-2A'&&x.id!==s.id),promo=all.find(x=>x.class_id==='cl-3A');
  db.prepare('UPDATE attendance SET day=? WHERE student_id IN (?,?,?)').run(yesterday,s.id,r.id,promo.id);
  const before=(await req('/challans?student_id='+s.id)).length;
  await req('/students/'+s.id+'/lifecycle','admin','POST',{kind:'withdrawal',reason:'Synthetic withdrawal'});
  assert.equal((await req('/students')).find(x=>x.id===s.id).status,'inactive');
  assert.equal((await req('/attendance?date='+today)).some(x=>x.id===s.id),false);
  assert.ok((await req('/attendance?date='+yesterday)).some(x=>x.id===s.id));
  assert.equal((await req('/challans?student_id='+s.id)).length,before);
  // Simulate an existing inactive pupil from before the lifecycle feature.
  db.prepare("UPDATE students SET status='inactive' WHERE id=?").run(r.id);
  await req('/students/'+r.id+'/lifecycle','admin','POST',{kind:'reactivation',class_id:r.class_id,roll:r.roll,reason:'Returning enrollment'});
  assert.equal((await req('/students')).find(x=>x.id===r.id).status,'active');
  await req('/students/'+promo.id+'/lifecycle','admin','POST',{kind:'promotion',class_id:'cl-2A',roll:'88',reason:'Invalid lower grade'},400);
  await req('/students/'+promo.id+'/lifecycle','admin','POST',{kind:'promotion',class_id:'cl-4A',roll:'88',reason:'Synthetic promotion'});
  assert.ok((await req('/audit')).some(x=>x.event==='student.promotion'));
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
 });
 await t.test('staff records linked to existing teacher, duplicate validation and archive/restore',async()=>{
  const b={staff_no:'DEMO-STF001',name:'Demo staff member',designation:'Teacher',department:'Academics',joined_on:today,user_id:'u-teacher'};
  const staff=await req('/staff','admin','POST',b,201);
  await req('/staff','admin','POST',{...b,staff_no:'DEMO-STF002'},409);
  await req('/staff','admin','POST',{...b,staff_no:'DEMO-STF003',user_id:'u-parent'},404);
  await req('/staff/'+staff.id,'admin','PATCH',{...b,department:'Science'});
  assert.equal((await req('/staff')).find(x=>x.id===staff.id).department,'Science');
  await req('/staff/'+staff.id,'admin','PATCH',{active:false});
  assert.equal((await req('/staff')).find(x=>x.id===staff.id).status,'inactive');
  assert.equal((await req('/me','teacher')).user.role,'teacher');
  await req('/staff/'+staff.id,'admin','PATCH',{active:true});
  assert.equal((await req('/staff')).find(x=>x.id===staff.id).status,'active');
  await req('/staff/unknown','admin','PATCH',{active:false},404);
  assert.ok((await req('/audit')).some(x=>x.event==='staff.reactivated'));
 });
});
