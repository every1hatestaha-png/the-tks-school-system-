// Phase 2: concessions, tuition, privileged accounts, audit values, MFA and sign-in lockout.
import test from 'node:test';
import assert from 'node:assert/strict';
import {start,emptyDatabase,migrate,PASSWORD,S,today,month} from './harness.mjs';
const yes={decision:'approved',reason:'Checked with the principal'};
const pending=async(call,who='admin2')=>(await call(who,'GET','/api/controls?status=pending')).data.requests;
const profile={name:'Student 1',guardian:'Guardian 1',roll:'1'};

test('concessions and tuition need a second person',async t=>{
 const {db,call}=await start(),value=(t,f,id)=>db.prepare('SELECT '+f+' v FROM '+t+' WHERE id=?').get(id).v;
 await t.test('a concession waits, then applies with before and after values in the log',async()=>{
  assert.equal((await call('admin1','PATCH','/api/students/s1',{...profile,concession:5000})).status,400,'reason is required');
  const r=await call('admin1','PATCH','/api/students/s1',{...profile,guardian:'New Guardian',concession:5000,reason:'Staff child'});
  assert.deepEqual([r.status,r.data.pending_approval],[200,true]);assert.equal(value('students','concession','s1'),0);assert.equal(value('students','guardian','s1'),'New Guardian');
  const [q]=await pending(call);assert.deepEqual([q.old_value,q.new_value,q.can_decide],[0,5000,1]);
  assert.equal((await call('admin1','POST','/api/controls/'+q.id+'/decision',yes)).status,403);
  assert.equal((await call('accountant','POST','/api/controls/'+q.id+'/decision',yes)).status,403);
  assert.equal((await call('foreign','POST','/api/controls/'+q.id+'/decision',yes)).status,404);
  assert.equal((await call('teacher','GET','/api/controls')).status,403);
  assert.equal((await call('admin2','POST','/api/controls/'+q.id+'/decision',yes)).status,201);
  assert.equal(value('students','concession','s1'),5000);
  assert.equal((await call('admin2','POST','/api/controls/'+q.id+'/decision',yes)).status,409);
  const log=(await call('admin1','GET','/api/audit')).data;
  assert.deepEqual(log.find(x=>x.event==='control.student_concession_approved').changes,[{field:'concession',from:'0',to:'5000'}]);
  assert.deepEqual(log.find(x=>x.event==='student.profile_updated').changes,[{field:'guardian',from:'Guardian 1',to:'New Guardian'}]);
 });
 await t.test('direct database changes are refused, and an old approval cannot be reused',async()=>{
  for(const sql of ["UPDATE students SET concession=1 WHERE id='s2'","UPDATE classes SET monthly_fee=1 WHERE id='c1'","INSERT INTO control_gate SELECT id,school_id,kind,target_id FROM control_requests","DELETE FROM control_requests","UPDATE control_decisions SET decision='rejected'","DELETE FROM audit_changes","DELETE FROM access_control_policy"])assert.throws(()=>db.exec(sql),/constraint failed/,sql);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM control_gate').get().n,0);
 });
 await t.test('a class fee waits, and a stale request cannot be approved',async()=>{
  assert.equal((await call('admin1','PATCH','/api/classes/c1',{room:'Room 9',capacity:500,monthly_fee:6000,reason:'New session'})).data.pending_approval,true);
  assert.equal((await call('accountant','POST','/api/controls',{kind:'class_fee',target_id:'c1',new_value:7000,reason:'Duplicate'})).status,409);
  assert.equal(value('classes','monthly_fee','c1'),5000);assert.equal(value('classes','room','c1'),'Room 9');
  let q=(await pending(call)).find(x=>x.kind==='class_fee');assert.equal((await call('admin2','POST','/api/controls/'+q.id+'/decision',yes)).status,201);assert.equal(value('classes','monthly_fee','c1'),6000);
  await call('accountant','POST','/api/controls',{kind:'student_concession',target_id:'s0',new_value:6000,reason:'Full waiver'});
  await call('admin1','PATCH','/api/classes/c1',{room:'Room 9',capacity:500,monthly_fee:4000,reason:'Reduction'});
  const all=await pending(call);await call('admin2','POST','/api/controls/'+all.find(x=>x.kind==='class_fee').id+'/decision',yes);
  assert.equal((await call('admin2','POST','/api/controls/'+all.find(x=>x.kind==='student_concession').id+'/decision',yes)).status,409);
  assert.equal(value('students','concession','s0'),0);
 });
 await t.test('admission starts at full fee until its concession is approved',async()=>{
  const r=await call('admin1','POST','/api/students',{class_id:'c2',admission_no:'NEW1',name:'New',guardian:'G',roll:'n1',concession:500,admitted:today,reason:'Sibling'});
  assert.equal(r.status,201);assert.equal(r.data.pending_approval,true);assert.equal(value('students','concession',r.data.id),0);
 });
 await t.test('bulk import also waits, and fee changes can be approved together',async()=>{
  const body={kind:'admissions',rows:[1,2,3].map(i=>({admission_no:'B'+i,name:'Bulk '+i,guardian:'G',grade:'Grade 2',section:'A',roll:'b'+i,concession:i===3?0:100*i,admitted:today}))};
  const v=await call('admin1','POST','/api/admin/batches/validate',body);assert.equal(v.data.valid,true,JSON.stringify(v.data));
  assert.equal((await call('admin1','POST','/api/admin/batches/commit',{...body,token:v.data.token})).status,201);
  assert.equal(db.prepare("SELECT SUM(concession) n FROM students WHERE admission_no LIKE 'B_'").get().n,0);
  const ids=(await pending(call)).filter(x=>x.reason==='Bulk admission import').map(x=>x.id);assert.equal(ids.length,2);
  assert.equal((await call('admin2','POST','/api/controls/decisions',{...yes,ids})).data.count,2);
  assert.equal(db.prepare("SELECT SUM(concession) n FROM students WHERE admission_no LIKE 'B_'").get().n,300);
 });
 await t.test('a new section cannot be billed before its fee is approved',async()=>{
  const c=(await call('admin1','POST','/api/classes',{grade:'Grade 3',section:'A',room:'R3',capacity:20,monthly_fee:5500})).data;assert.equal(c.pending_approval,true);
  await call('admin1','POST','/api/students',{class_id:c.id,admission_no:'NEW3',name:'Three',guardian:'G',roll:'1',concession:0,admitted:today});
  const bill={month,due_date:month+'-28'},r=await call('accountant','POST','/api/challans/generate',bill);assert.equal(r.status,409);assert.match(r.data.error,/no approved tuition/);
  const q=(await pending(call)).find(x=>x.target_id===c.id);await call('admin2','POST','/api/controls/'+q.id+'/decision',yes);
  assert.equal((await call('accountant','POST','/api/challans/generate',bill)).status,201);
  assert.equal(db.prepare('SELECT gross FROM challans WHERE class_id=?').get(c.id).gross,5500);
 });
 await t.test('only the requester can withdraw',async()=>{
  const q=(await pending(call)).find(x=>x.kind==='student_concession'&&x.maker_name==='admin1');
  assert.equal((await call('admin2','POST','/api/controls/'+q.id+'/decision',{decision:'withdrawn',reason:'no longer'})).status,403);
  assert.equal((await call('admin1','POST','/api/controls/'+q.id+'/decision',{decision:'withdrawn',reason:'no longer'})).status,201);
 });
});

test('privileged accounts need two people from start to finish',async t=>{
 const {db,call,login,enrol}=await start(),NEW='another-long-password-9';let made;
 await t.test('one person cannot create a working administrator or accountant',async()=>{
  for(const role of ['admin','accountant']){const r=await call('admin1','POST','/api/admin/accounts',{role,email:role+'9@demo.invalid',name:role+' nine',reason:'New hire'});assert.equal(r.data.pending_approval,true);if(role==='admin')made=r.data;assert.equal((await call('x'+role,'POST','/api/login',{email:r.data.email,password:r.data.temporary_password})).status,401)}
  assert.throws(()=>db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?,1)').run('z',S,'z@demo.invalid','Z','admin','x',null),/second person/);
  assert.throws(()=>db.exec("UPDATE users SET role='admin' WHERE id='teacher'"),/second person/);
  assert.equal((await call('admin1','POST','/api/admin/accounts',{role:'teacher',email:'t9@demo.invalid',name:'T'})).data.pending_approval,undefined);
 });
 await t.test('password holder and approver must both take part in activation',async()=>{
  const q=(await pending(call)).find(x=>x.target_id===made.id);assert.ok(!('credential_hash' in q));
  assert.equal((await call('admin1','POST','/api/controls/'+q.id+'/decision',yes)).status,403);
  const done=await call('admin2','POST','/api/controls/'+q.id+'/decision',yes);assert.equal(done.status,201);assert.match(done.data.activation_code,/^[a-f0-9]{16}$/);
  assert.equal((await call('new','POST','/api/login',{email:made.email,password:made.temporary_password})).status,200);
  assert.equal((await call('new','GET','/api/students')).status,403);
  const change={current_password:made.temporary_password,new_password:NEW};
  assert.equal((await call('new','POST','/api/account/change-password',change)).status,403);
  assert.equal((await call('new','POST','/api/account/change-password',{...change,activation_code:'0'.repeat(16)})).status,403);
  assert.equal((await call('new','POST','/api/account/change-password',{...change,activation_code:done.data.activation_code})).status,200);
  assert.match((await call('new','GET','/api/students')).data.error,/two-step/);
  // Until activation is complete the new administrator does not count as a reviewer.
  await enrol('new',NEW);assert.equal((await call('new','GET','/api/students')).status,200);
 });
 await t.test('an administrator can be reset or removed only with approval',async()=>{
  assert.equal((await call('admin1','PATCH','/api/admin/accounts/admin1',{active:false,reason:'self'})).status,403);
  const r=await call('admin1','PATCH','/api/admin/accounts/admin2',{action:'reset',reason:'Lost phone'});assert.equal(r.data.pending_approval,true);
  assert.equal((await call('admin2','GET','/api/students')).status,200,'still works until approved');
  const q=(await pending(call,'admin1')).find(x=>x.target_id==='admin2');
  assert.equal((await call('admin2','POST','/api/controls/'+q.id+'/decision',yes)).status,403,'cannot approve a change to yourself');
  // The third administrator is an eligible reviewer, so an accountant is not.
  assert.equal((await call('accountant','POST','/api/controls/'+q.id+'/decision',yes)).status,403);
 });
 await t.test('removing an accountant is immediate, restoring one is not',async()=>{
  assert.equal((await call('admin1','PATCH','/api/admin/accounts/accountant',{active:false})).data.active,false);
  assert.equal((await call('accountant','GET','/api/me')).status,401);
  assert.equal((await call('admin1','PATCH','/api/admin/accounts/accountant',{active:true,reason:'Returned'})).data.pending_approval,true);
  assert.equal(db.prepare("SELECT active FROM users WHERE id='accountant'").get().active,0);
 });
});

test('with only two administrators an accountant can approve a reset',async()=>{
 const {db,call,login}=await start();
 const r=await call('admin1','PATCH','/api/admin/accounts/admin2',{action:'reset',reason:'Lost phone'}),q=(await pending(call,'accountant'))[0];assert.equal(q.can_decide,1);
 const done=await call('accountant','POST','/api/controls/'+q.id+'/decision',yes);assert.equal(done.status,201);
 assert.equal((await call('admin2','GET','/api/me')).status,401);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM mfa_factors WHERE user_id='admin2'").get().n,0);
 assert.equal((await login('admin2',{password:r.data.temporary_password})).status,200);
 // An accountant still cannot approve money changes.
 await call('admin1','PATCH','/api/classes/c1',{room:'R',capacity:500,monthly_fee:1,reason:'Test'});
 const fee=(await pending(call,'accountant')).find(x=>x.kind==='class_fee');assert.equal((await call('accountant','POST','/api/controls/'+fee.id+'/decision',yes)).status,403);
});

test('two-step sign-in',async t=>{
 const {db,call,login,code,mod,jars}=await start();let codes;
 await t.test('matches the RFC 6238 test vector',async()=>{assert.equal(await mod.mfaCode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',Math.floor(1111111109/30)),'081804')});
 await t.test('password alone is not enough, and a code works once',async()=>{
  const fresh='laptop',mail={email:'admin1@demo.invalid',password:PASSWORD};
  const a=await call(fresh,'POST','/api/login',mail);assert.deepEqual([a.status,a.data.mfa_required],[401,true]);assert.equal(jars[fresh]['__Host-tks_session'],undefined);
  const c=await code('admin1');assert.equal((await call(fresh,'POST','/api/login',{...mail,code:'000000'===c?'111111':'000000'})).status,401);
  assert.equal((await call(fresh,'POST','/api/login',{...mail,code:c})).status,200);
  assert.equal((await call('other','POST','/api/login',{...mail,code:c})).status,401);
 });
 await t.test('a wrong password does not reveal that two-step is on',async()=>{assert.equal((await call('q','POST','/api/login',{email:'admin1@demo.invalid',password:'wrong'})).data.mfa_required,undefined)});
 await t.test('recovery codes work once and can be replaced',async()=>{
  const r=await call('admin2','POST','/api/account/mfa/recovery-codes',{current_password:PASSWORD,code:await code('admin2')});assert.equal(r.status,200);codes=r.data.recovery_codes;assert.equal(new Set(codes).size,8);
  const go=who=>call(who,'POST','/api/login',{email:'admin2@demo.invalid',password:PASSWORD,code:codes[0]});
  assert.equal((await go('r1')).status,200);assert.equal((await go('r2')).status,401);
  assert.equal((await call('r1','GET','/api/account/security')).data.recovery_codes_left,7);
 });
 await t.test('secrets and codes are not stored in readable form',()=>{
  const all=JSON.stringify([db.prepare('SELECT * FROM mfa_factors').all(),db.prepare('SELECT * FROM mfa_recovery_codes').all()]);
  assert.ok(!all.includes(codes[1].replaceAll('-','')));assert.ok(db.prepare('SELECT secret_sealed s FROM mfa_factors').all().every(x=>/^v1:/.test(x.s)));
 });
 await t.test('it is optional for a teacher',async()=>{assert.equal((await call('teacher','GET','/api/students')).status,200);assert.equal((await call('teacher','GET','/api/account/security')).data.mfa_enforced,false)});
});

test('an administrator without two-step can only set it up',async()=>{
 const {call,enrol}=await start({only:['admin1']});
 assert.equal((await call('admin1','GET','/api/me')).data.user.must_setup_mfa,true);
 for(const [m,p,b] of [['GET','/api/students'],['GET','/api/audit'],['POST','/api/classes',{}],['POST','/api/account/revoke-other-sessions',{}]])assert.equal((await call('admin1',m,p,b)).status,403,p);
 assert.equal((await enrol('admin1')).length,8);assert.equal((await call('admin1','GET','/api/students')).status,200);
});

test('a stranger cannot lock someone out',async()=>{
 const {call,login,code}=await start(),mail='admin1@demo.invalid';
 for(let i=0;i<130;i++)await call(null,'POST','/api/login',{email:mail,password:'wrong'},{ip:'203.0.113.'+i});
 assert.equal((await call(null,'POST','/api/login',{email:mail,password:PASSWORD},{ip:'198.51.100.1'})).status,429,'an unknown browser is still slowed down');
 assert.equal((await login('admin1',{code:await code('admin1')},{ip:'198.51.100.2'})).status,200,'the known browser still works');
 // The allowance is tied to one email address and still has a limit.
 let last;for(let i=0;i<12;i++)last=await login('admin1',{password:'wrong'});assert.equal(last.status,429);
});

test('21 bad attempts no longer block even a new browser',async()=>{
 const {call}=await start(),mail='teacher@demo.invalid';
 for(let i=0;i<21;i++)await call(null,'POST','/api/login',{email:mail,password:'wrong'},{ip:'203.0.113.'+i});
 assert.equal((await call(null,'POST','/api/login',{email:mail,password:PASSWORD},{ip:'198.51.100.1'})).status,200);
});

test('the migration keeps existing records and switches the policy on',()=>{
 const db=emptyDatabase(1);
 db.exec("INSERT INTO schools VALUES('A','A','M','2026–27',1);INSERT INTO classes VALUES('k','A','Grade 1','A','R',30,5000);INSERT INTO students VALUES('p','A','k','1','P','G','1','active',700,'2026-01-01');INSERT INTO users VALUES('u','A','u@demo.invalid','U','admin','h',NULL,1)");
 const before=JSON.stringify(['classes','students','users'].map(t=>db.prepare('SELECT * FROM '+t).all()));migrate(db,2);
 assert.equal(JSON.stringify(['classes','students','users'].map(t=>db.prepare('SELECT * FROM '+t).all())),before);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM access_control_policy').get().n,1);
 assert.throws(()=>db.exec('UPDATE students SET concession=0'),/second person/);assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
});
