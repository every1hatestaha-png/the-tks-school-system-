import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {openDb} from '../src/db.mjs';
import {seedDemo} from '../src/seed.mjs';
import {createServer} from '../src/server.mjs';
import {schoolDay} from '../src/admin.mjs';
import {nextSession} from '../src/batch-admin.mjs';
async function setup(t){
 const db=openDb(':memory:'),password='synthetic-fixture-only-password';
 seedDemo(db,password);
 const server=createServer({db});server.listen(0,'127.0.0.1');await once(server,'listening');
 const url='http://127.0.0.1:'+server.address().port,cookies={};
 t.after(async()=>{await new Promise(r=>server.close(r));db.close()});
 async function req(path,method='GET',body,role='admin',expected=200){
  const r=await fetch(url+'/api'+path,{method,headers:{...(body!==undefined?{'content-type':'application/json'}:{}),...(cookies[role]?{cookie:cookies[role]}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  const d=await r.json();assert.equal(r.status,expected,JSON.stringify(d));if(r.headers.has('set-cookie'))cookies[role]=r.headers.get('set-cookie').split(';')[0];return d;
 }
 for(const role of ['admin','parent','teacher'])await req('/login','POST',{email:role+'@demo.invalid',password},role);
 return {db,req};
}
test('bulk admission validates and commits whole batches, rejects stale plans, tracks runs',async t=>{
 const {db,req}=await setup(t),day=schoolDay();
 const cls=await req('/classes','POST',{grade:'Grade 11',section:'A',room:'QA room',capacity:2,monthly_fee:5000},'admin',201);
 const row={admission_no:'DEMO-BULK-001',name:'Fictional, Student',guardian:'Fictional Guardian',grade:'Grade 11',section:'A',roll:'01',concession:'0',admitted:day};
 const invalid={kind:'admissions',rows:[row,{...row,admission_no:'DEMO-BULK-002'}]};
 assert.equal((await req('/admin/batches/validate','POST',invalid)).valid,false);
 await req('/admin/batches/commit','POST',invalid,'admin',409);
 assert.equal(db.prepare('SELECT count(*) AS n FROM students WHERE class_id=?').get(cls.id).n,0);
 const b={kind:'admissions',rows:[row,{...row,admission_no:'DEMO-BULK-002',roll:'02'}]},p=await req('/admin/batches/validate','POST',b);assert.equal(p.valid,true);
 await req('/admin/batches/validate','POST',b,'teacher',403);
 await req('/admin/batches/commit','POST',{...b,token:'wrong'},'admin',409);
 const r=await req('/admin/batches/commit','POST',{...b,token:p.token},'admin',201);assert.equal(r.count,2);
 assert.equal((await req('/admin/batches/'+r.id+'/items')).items.length,2);
 assert.equal(db.prepare('SELECT count(*) AS n FROM students WHERE class_id=?').get(cls.id).n,2);
 await req('/admin/batches/commit','POST',{...b,token:p.token},'admin',409);
 assert.equal((await req('/admin/batches')).runs.length,1);
});
test('bulk promotion and school rollover preserve invoices, published results and class history',async t=>{
 const {db,req}=await setup(t),day=schoolDay(),prior=new Date(Date.parse(day)-86400000).toISOString().slice(0,10);
 db.prepare('UPDATE attendance SET day=? WHERE day>=?').run(prior,day);
 const rows=(await req('/students')).filter(x=>x.status==='active');
 const linked=(await req('/students','GET',undefined,'parent'))[0],invoice=(await req('/challans?month=2026-12','GET',undefined,'parent'))[0],result=await req('/exams/ex-demo','GET',undefined,'parent');
 const target=rows.find(x=>x.class_id==='cl-10A');
 const b={kind:'rollover',to_session:'2027–28',rows:rows.map(st=>st.id===linked.id?{student_id:st.id,outcome:'promote',to_class_id:'cl-10A',roll:'98'}:st.id===target.id?{student_id:st.id,outcome:'graduate'}:{student_id:st.id,outcome:'retain'})};
 assert.equal(nextSession('2099–00'),'2100–01');
 const incomplete=await req('/admin/batches/validate','POST',{...b,rows:b.rows.slice(1)});assert.equal(incomplete.valid,false);
 const p=await req('/admin/batches/validate','POST',b);assert.ok(p.valid,JSON.stringify(p));assert.equal(p.summary.promote,1);
 const r=await req('/admin/batches/commit','POST',{...b,token:p.token},'admin',201);
 assert.equal(r.session,'2027–28');
 assert.equal((await req('/me')).school.session,'2027–28');
 assert.equal((await req('/students','GET',undefined,'parent'))[0].class_id,'cl-10A');
 const historic=await req('/exams/ex-demo','GET',undefined,'parent');assert.deepEqual(historic.marks,result.marks);assert.equal(historic.exam.academic_session,'2026–27');
 assert.deepEqual((await req('/challans?month=2026-12','GET',undefined,'parent'))[0],invoice);
 assert.equal((await req('/students')).find(x=>x.id===target.id).status,'inactive');
 assert.equal((await req('/admin/batches/'+r.id+'/items')).items.length,rows.length);
 assert.equal((await req('/timetable')).length,0);
 const second=await req('/admin/batches/validate','POST',{kind:'rollover',to_session:'2028–29',rows:(await req('/students')).filter(x=>x.status==='active').map(x=>({student_id:x.id,outcome:'retain'}))});
 assert.equal(second.valid,false);assert.ok(second.issues.some(x=>x.includes('already occurred')));
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM school_timetable').get().n>0,true);
 assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
 await req('/admin/batches/commit','POST',{...b,token:p.token},'admin',409);
});
test('account provisioning has unique temporary credentials, forced rotation, role scope and session revocation',async t=>{
 const {db,req}=await setup(t);
 const b={name:'Demo New Teacher',email:'new-teacher@demo.invalid',role:'teacher'};
 await req('/admin/accounts','POST',b,'teacher',403);
 await req('/admin/accounts','POST',{...b,role:'admin'},'admin',400);
 const a=await req('/admin/accounts','POST',b,'admin',201);assert.ok(a.temporary_password.length>=32);
 assert.ok(!db.prepare('SELECT password_hash FROM users WHERE id=?').get(a.id).password_hash.includes(a.temporary_password));
 const list=await req('/admin/accounts');assert.ok(!JSON.stringify(list).includes('password_hash'));assert.equal(list.accounts.find(x=>x.id===a.id).requires_change,1);
 await req('/login','POST',{email:b.email,password:a.temporary_password},'new');
 assert.equal((await req('/me','GET',undefined,'new')).user.must_change_password,true);
 await req('/dashboard','GET',undefined,'new',403);
 await req('/account/change-password','POST',{current_password:a.temporary_password,new_password:'rotated-synthetic-password'},'new');
 assert.equal((await req('/me','GET',undefined,'new')).user.must_change_password,false);
 await req('/dashboard','GET',undefined,'new');
 await req('/admin/accounts/'+a.id,'PATCH',{active:false});
 await req('/me','GET',undefined,'new',401);
 await req('/admin/accounts/'+a.id,'PATCH',{active:true});
 const r=await req('/admin/accounts/'+a.id,'PATCH',{action:'reset'});assert.notEqual(r.temporary_password,a.temporary_password);
 await req('/login','POST',{email:b.email,password:r.temporary_password},'new');
 assert.equal((await req('/me','GET',undefined,'new')).user.must_change_password,true);
 await req('/admin/accounts/u-admin','PATCH',{active:false},'admin',403);
});

test('promotion handles chained roll movements atomically and rejects changes after preview',async t=>{
 const {db,req}=await setup(t),day=schoolDay(),prior=new Date(Date.parse(day)-86400000).toISOString().slice(0,10);
 db.prepare('UPDATE attendance SET day=? WHERE day>=?').run(prior,day);
 const pupils=await req('/students'),a=pupils.find(x=>x.class_id==='cl-2A'&&x.roll==='01'),b=pupils.find(x=>x.class_id==='cl-3A'&&x.roll==='01');
 const plan={kind:'promotion',rows:[{student_id:a.id,outcome:'promote',to_class_id:'cl-3A',roll:'01'},{student_id:b.id,outcome:'promote',to_class_id:'cl-4A',roll:'98'}]};
 const p=await req('/admin/batches/validate','POST',plan);assert.ok(p.valid,JSON.stringify(p));
 // A new attendance entry between preview and commit must reject both changes.
 await req('/attendance','POST',{date:day,entries:[{student_id:b.id,status:'Present'}]});
 await req('/admin/batches/commit','POST',{...plan,token:p.token},'admin',409);
 assert.equal(db.prepare('SELECT class_id FROM students WHERE id=?').get(a.id).class_id,'cl-2A');
 assert.equal(db.prepare('SELECT count(*) AS n FROM admin_batch_runs').get().n,0);
 db.prepare('DELETE FROM attendance WHERE day=? AND student_id=?').run(day,b.id); // synthetic test fixture only
 const fresh=await req('/admin/batches/validate','POST',plan);
 await req('/admin/batches/commit','POST',{...plan,token:fresh.token},'admin',201);
 assert.equal(db.prepare('SELECT class_id FROM students WHERE id=?').get(a.id).class_id,'cl-3A');
 assert.equal(db.prepare('SELECT class_id FROM students WHERE id=?').get(b.id).class_id,'cl-4A');
 assert.equal(db.prepare('SELECT count(*) AS n FROM students WHERE roll LIKE ?').get('~bulk:%').n,0);
});
