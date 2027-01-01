// One administrator: everything they enter takes effect at once, and students and parents cannot sign in.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {start,S,today,month,PASSWORD} from './harness.mjs';
const id=()=>crypto.randomUUID(),back=n=>new Date(Date.parse(today)-n*86400000).toISOString().slice(0,10),ahead=n=>back(-n);
const post=kit=>async(path,body,who='admin1')=>kit.call(who,'POST',path,body);
test('a school with one administrator',async t=>{
 const kit=await start(),{call,db}=kit,send=post(kit),one=(q,...a)=>db.prepare(q).get(...a),ok=(r,s=201)=>{assert.equal(r.status,s,JSON.stringify(r.data));return r.data};
 db.prepare('INSERT INTO approval_policy VALUES(?,1,0)').run(S);
 const waiting=()=>['finance_approval_requests r LEFT JOIN finance_approval_decisions d ON d.request_id=r.id','control_requests r LEFT JOIN control_decisions d ON d.request_id=r.id','academic_requests r LEFT JOIN academic_decisions d ON d.request_id=r.id','fee_plans r LEFT JOIN fee_plan_decisions d ON d.subject_id=r.id','inv_requests r LEFT JOIN inv_decisions d ON d.request_id=r.id','hr_leave_requests r LEFT JOIN hr_leave_decisions d ON d.request_id=r.id','comm_messages r LEFT JOIN comm_decisions d ON d.message_id=r.id'].reduce((n,q)=>n+one('SELECT COUNT(*) n FROM '+q+' WHERE d.decision IS NULL').n,0);
 let staff;
 await t.test('the second administrator is switched off and cannot come back',async()=>{
  const r=ok(await call('admin1','PATCH','/api/admin/accounts/admin2',{active:false,reason:'One administrator'}));assert.equal(r.pending_approval,undefined);assert.equal(one("SELECT active FROM users WHERE id='admin2'").active,0);
  assert.equal((await call('admin2','GET','/api/me')).status,401);assert.equal((await call('admin1','PATCH','/api/admin/accounts/admin2',{active:true,reason:'Again'})).status,409);
  assert.equal((await send('/api/admin/accounts',{role:'admin',email:'x@demo.invalid',name:'X',reason:'Extra'})).status,409);
  assert.throws(()=>db.exec("UPDATE users SET active=0 WHERE id='admin1'"),/constraint failed/);assert.equal((await call('admin1','GET','/api/me')).data.user.single_admin,1);assert.equal(waiting(),0);
 });
 await t.test('an accountant account works with its temporary password alone',async()=>{
  const r=ok(await send('/api/admin/accounts',{role:'accountant',email:'cash2@demo.invalid',name:'Cash Two',reason:'Fee counter'}));assert.ok(r.temporary_password);assert.equal(r.pending_approval,undefined);assert.equal(one('SELECT COUNT(*) n FROM account_activations').n,0);
  ok(await send('/api/login',{email:'cash2@demo.invalid',password:r.temporary_password},'cash2'),200);assert.ok(!(await call('cash2','GET','/api/me')).data.user.needs_activation_code);
  const again=ok(await call('admin1','PATCH','/api/admin/accounts/'+r.id,{action:'reset',reason:'Forgot it'}));assert.ok(again.temporary_password);assert.equal(one('SELECT COUNT(*) n FROM account_activations').n,0);
 });
 await t.test('salaries are added and paid without a second person',async()=>{
  staff=ok(await send('/api/staff',{staff_no:'T-1',name:'Ayesha Demo',designation:'Teacher',department:'Academic',joined_on:back(60)})).id;
  const salary={workflow:'salary_accrue',target_id:staff,period:month,posted_on:today,amount:30000,reference:'Jan',reason:'Monthly salary'},body={request_id:id(),kind:'voucher',payload:salary};
  assert.equal(ok(await send('/api/finance/approvals',body)).status,'approved');const due=one("SELECT id,balance FROM finance_obligation_balances");assert.equal(due.balance,30000);
  assert.equal((await send('/api/finance/approvals',body)).status,200,'sending it twice changes nothing');assert.equal(one('SELECT COUNT(*) n FROM finance_operations').n,1);
  ok(await send('/api/finance/approvals',{request_id:id(),kind:'voucher',payload:{workflow:'obligation_pay',target_id:due.id,posted_on:today,amount:30000,account:'cash',reference:'',reason:'Paid in cash'}}));
  assert.equal(one('SELECT balance FROM finance_obligation_balances').balance,0);const d=one("SELECT decided_by,reason FROM finance_approval_decisions LIMIT 1");assert.equal(d.decided_by,'admin1');assert.match(d.reason,/administrator/);
 });
 await t.test('a refused entry posts nothing, leaves nothing waiting, and the same form can be sent again',async()=>{
  const key=id(),pay=amount=>({request_id:key,kind:'voucher',payload:{workflow:'obligation_pay',target_id:one('SELECT id FROM finance_obligation_balances').id,posted_on:today,amount,account:'cash',reference:'',reason:'Too much'}}),before=one('SELECT COUNT(*) n FROM finance_operations').n;
  const r=await send('/api/finance/approvals',pay(5));assert.ok(r.status>=400,JSON.stringify(r.data));assert.equal(one('SELECT COUNT(*) n FROM finance_operations').n,before);assert.equal(waiting(),0);
  const again=await send('/api/finance/approvals',pay(6));assert.ok(again.status>=400);assert.doesNotMatch(again.data.error,/identifier|different details/);assert.equal(waiting(),0);
 });
 await t.test('tuition, concessions, extra fees and vouchers apply at once',async()=>{
  ok(await call('admin1','PATCH','/api/classes/c1',{monthly_fee:6000,capacity:500,room:'Room c1',reason:'New year'}),200);assert.equal(one("SELECT monthly_fee f FROM classes WHERE id='c1'").f,6000);
  ok(await send('/api/students',{class_id:'c2',admission_no:'NEW1',name:'New',guardian:'G',roll:'n1',concession:500,admitted:today,reason:'Sibling'}));assert.equal(one("SELECT concession c FROM students WHERE admission_no='NEW1'").c,500);
  ok(await send('/api/controls',{kind:'student_concession',target_id:'s0',new_value:1000,reason:'Staff child'}));assert.equal(one("SELECT concession c FROM students WHERE id='s0'").c,1000);
  const plan=ok(await send('/api/fees/plans',{head:'Lab fee',audience:'school',amount:100,from_month:month,reason:'Lab'}));assert.equal(plan.status,'approved');ok(await send('/api/fees/plans/'+plan.id+'/stop',{last_month:month,reason:'One month only'}));assert.equal(one("SELECT COUNT(*) n FROM fee_plan_stop_status WHERE status='approved'").n,1);
  ok(await send('/api/finance/approvals',{request_id:id(),kind:'voucher',payload:{posted_on:today,debit_account:'supplies',credit_account:'cash',amount:50,description:'Chalk',reference:''}}));assert.equal(one('SELECT COUNT(*) n FROM finance_vouchers').n,1);assert.equal(waiting(),0);
 });
 await t.test('results, corrections and old attendance take effect at once',async()=>{
  const e=ok(await send('/api/exams',{name:'Mid term',term:'Term 1',class_id:'c1',date:today,subjects:[{name:'English',total:50}]})).id,d=(await call('admin1','GET','/api/exams/'+e)).data;
  ok(await send('/api/exams/'+e+'/marks',{entries:d.students.map(s=>({student_id:s.id,subject_id:d.subjects[0].id,obtained:30}))}),200);ok(await send('/api/exams/'+e+'/submit',{note:''}));assert.equal(one('SELECT published p FROM exams WHERE id=?',e).p,1);
  ok(await send('/api/exams/'+e+'/corrections',{student_id:'s0',subject_id:d.subjects[0].id,obtained:35,reason:'Recount'}));assert.equal(one("SELECT obtained o FROM marks_current WHERE student_id='s0'").o,35);
  ok(await send('/api/attendance',{date:back(20),entries:[{student_id:'s0',status:'Absent'}],reason:'Register was late'}));assert.equal(one("SELECT status s FROM attendance WHERE student_id='s0' AND day=?",back(20)).s,'Absent');assert.equal(waiting(),0);
 });
 await t.test('leave, stock, notices, cash and settings need no second person',async()=>{
  ok(await send('/api/hr/leave',{request_id:id(),staff_id:staff,start_on:ahead(3),end_on:ahead(4),category:'Personal',reason:'Family event'}));assert.equal(one('SELECT status s FROM hr_leave_status').s,'approved');
  ok(await send('/api/inventory/requests',{request_id:id(),kind:'asset_register',code:'PC-1',name:'Computer',category:'IT',location:'office',event_on:today,reason:'Existing computer'}));assert.equal(one('SELECT status s FROM inv_request_status').s,'approved');
  const note=x=>send('/api/comms/messages',{request_id:id(),kind:'notice',audience:'staff',title:'Staff meeting',body:'Meeting at 9 am.',ack_required:false,...x});assert.equal(ok(await note()).status,'published');assert.equal((await note({audience:'families'})).status,400);
  const sheet=ok(await call('admin1','GET','/api/finance/cash?day='+today),200),counted=await send('/api/finance/cash',{request_id:id(),day:today,expected:sheet.expected,notes:{100:1},note:'Opening float'});ok(counted);assert.equal(one('SELECT status s FROM finance_cash_status').s,'confirmed');
  const setup=(await call('admin1','GET','/api/institution/setup')).data,policy={...setup.policy,term_start:back(100),term_end:ahead(200),working_days:[1,2,3,4,5],fee_due_day:10,grading_bands:[{label:'A',min_percent:50},{label:'F',min_percent:0}]};
  const r=ok(await send('/api/institution/setup/revisions',{request_id:id(),base_revision:setup.base_revision,submit:true,reason:'First policy',policy}));assert.equal(r.version.status,'approved',JSON.stringify(r));assert.equal(waiting(),0);
 });
 await t.test('accountant and teacher requests still wait for the administrator, who can also finish old ones of their own',async()=>{
  const r=ok(await send('/api/finance/approvals',{request_id:id(),kind:'voucher',payload:{posted_on:today,debit_account:'supplies',credit_account:'cash',amount:70,description:'Paper',reference:''}},'accountant'));assert.equal(r.status,'pending');
  assert.equal((await send('/api/finance/approvals/'+r.id+'/decision',{decision:'approved',reason:'Mine'},'accountant')).status,403);ok(await send('/api/finance/approvals/'+r.id+'/decision',{decision:'approved',reason:'Checked'}));
  const other=ok(await send('/api/staff',{staff_no:'T-2',name:'Hamza Demo',designation:'Teacher',department:'Academic',joined_on:back(60)})).id,old=id();db.prepare('INSERT INTO finance_approval_requests VALUES(?,?,?,?,?,?,?)').run(old,S,id(),'voucher',JSON.stringify({workflow:'salary_accrue',target_id:other,related_id:'',period:month,posted_on:today,amount:25000,account:'salary',reference:'',reason:'Earlier request'}),'admin1',new Date().toISOString());
  ok(await send('/api/finance/approvals/'+old+'/decision',{decision:'approved',reason:'Salary checked'}));assert.equal(one('SELECT balance b FROM finance_obligation_balances WHERE target_id=?',other).b,25000);
 });
 await t.test('students and parents cannot sign in or be given a login, and their records stay',async()=>{
  const r=await send('/api/login',{email:'parent@demo.invalid',password:PASSWORD},'p');assert.equal(r.status,403);assert.match(r.data.error,/school office/);assert.equal((await send('/api/login',{email:'parent@demo.invalid',password:'wrong-password-123'},'p')).status,401);
  for(const role of ['parent','student'])assert.equal((await send('/api/admin/accounts',{role,email:role+'7@demo.invalid',name:'N',student_id:'s1',student_ids:['s1']})).status,400);
  assert.ok((await call('admin1','GET','/api/admin/accounts')).data.accounts.every(a=>!['parent','student'].includes(a.role)));assert.equal(one("SELECT COUNT(*) n FROM users WHERE role='parent'").n,1);assert.ok(one('SELECT COUNT(*) n FROM students').n>=12);
 });
 await t.test('other schools keep the two-person rule',()=>{db.exec("INSERT INTO users VALUES('f2','S2','f2@demo.invalid','F2','teacher','x',NULL,1)");assert.equal(one("SELECT COUNT(*) n FROM approval_policy WHERE school_id='S2'").n,0)});
});
test('a parent who is signed in when the change arrives is signed out',async()=>{const kit=await start({only:['parent']});assert.equal((await kit.call('parent','GET','/api/me')).status,200);kit.db.prepare('INSERT INTO approval_policy VALUES(?,1,0)').run(S);assert.equal((await kit.call('parent','GET','/api/me')).status,401)});
test('the screens no longer send a single administrator to a second person',()=>{const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');assert.doesNotMatch(app,/another administrator|second person|second administrator/i)});
