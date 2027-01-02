// The parts work on each other: admissions make challans, fees and salaries move the cash, advances come back out of salaries.
import test from 'node:test';
import assert from 'node:assert/strict';
import {start,S,today,month} from './harness.mjs';
const id=()=>crypto.randomUUID(),back=n=>new Date(Date.parse(today)-n*86400000).toISOString().slice(0,10);
async function school(){
 const kit=await start(),{db,call}=kit,one=(q,...a)=>db.prepare(q).get(...a),ok=(r,s=201)=>{assert.equal(r.status,s,JSON.stringify(r.data));return r.data};
 db.prepare('INSERT INTO approval_policy VALUES(?,1,0)').run(S);db.prepare('INSERT INTO school_director VALUES(?,?)').run(S,'admin2');
 return {...kit,one,ok,send:(p,b,who='admin1')=>call(who,'POST',p,b),get:async(p,who='admin1')=>ok(await call(who,'GET',p),200)};
}
test('a new student gets one challan, and it shows everywhere',async()=>{
 const {one,ok,send,get}=await school(),add=async x=>ok(await send('/api/students',{class_id:'c1',name:'New Child',guardian:'G',concession:0,admitted:today,...x})).id;
 const a=await add({admission_no:'N1',roll:'91'});assert.equal((await get('/api/students/'+a+'/overview')).billed_now,false);
 const made=ok(await send('/api/students/'+a+'/challan',{}));assert.equal(made.created,1);assert.ok(made.due_date>=today&&made.due_date.startsWith(month));assert.equal(ok(await send('/api/students/'+a+'/challan',{}),200).created,0);
 assert.equal(one('SELECT COUNT(*) n FROM challans').n,1,'nobody else is billed');assert.equal(one('SELECT COUNT(*) n FROM challan_lines').n,1);
 let v=await get('/api/students/'+a+'/overview');assert.equal(v.owed,5000);assert.deepEqual((await get('/api/students/owing?ids='+a+',s0')).map(r=>[r.student_id,r.owed]),[[a,5000]]);
 ok(await send('/api/challans/'+v.bills[0].id+'/payments',{amount:2000,paid_on:today,method:'Cash',reference:'',request_id:id()}));v=await get('/api/students/'+a+'/overview');assert.equal(v.owed,3000);assert.equal(v.bills[0].status,'Partial');
 const c=await get('/api/cashbook');assert.equal(c.money_in,2000);assert.equal(c.closing,2000);assert.match(c.rows[0].text,/^Fee from New Child, Grade 1 A$/);assert.equal(c.rows[0].who,'admin1');
 // The rest of the school is billed afterwards without touching this challan.
 assert.deepEqual(ok(await send('/api/challans/generate',{month,due_date:month+'-28'})),{created:12,skipped:1});
 // A discount that is still waiting holds the challan back, so the amount is not wrong.
 const b=ok(await send('/api/students',{class_id:'c1',name:'Two',guardian:'G',concession:1000,admitted:today,admission_no:'N2',roll:'92',reason:'Brother'})).id;assert.equal((await send('/api/students/'+b+'/challan',{})).status,409);assert.equal((await get('/api/students/'+b+'/overview')).discount_waiting,1000);
 const q=(await get('/api/requests','admin2')).waiting[0];ok(await send('/api/controls/'+q.id+'/decision',{decision:'approved',reason:'Yes it is'},'admin2'));ok(await send('/api/students/'+b+'/challan',{}));assert.equal((await get('/api/students/'+b+'/overview')).owed,4000);
 const h=await get('/api/home');assert.equal(h.students,14);assert.equal(h.unbilled,0);
});
test('who can open a student, a staff member and the cash book',async()=>{
 const {call,ok,send}=await school();for(const p of ['students/s0/overview','students/owing?ids=s0'])assert.equal((await call('teacher','GET','/api/'+p)).status,200,p);
 const own=(await call('teacher','GET','/api/students/s0/overview')).data;assert.ok(!('guardian' in own.student)&&!('concession' in own.student));assert.equal((await call('teacher','GET','/api/students/s1/overview')).status,404,'another class');assert.deepEqual((await call('teacher','GET','/api/students/owing?ids=s1')).data,[]);
 const f=ok(await send('/api/staff',{staff_no:'T-1',name:'Ayesha',designation:'Teacher',department:'A',joined_on:back(60)})).id;
 for(const p of ['cashbook','staff/'+f+'/overview'])assert.equal((await call('teacher','GET','/api/'+p)).status,403,p);assert.equal((await send('/api/students/s0/challan',{},'teacher')).status,403);
 for(const p of ['students/s0/overview','staff/'+f+'/overview'])assert.equal((await call('foreign','GET','/api/'+p)).status,404,p);assert.equal((await call('admin1','GET','/api/cashbook?day=2999-01-01')).status,400);
});
test('a salary advance leaves the cash at once and comes back out of later salaries',async t=>{
 const {db,call,one,ok,send,get}=await school(),f=ok(await send('/api/staff',{staff_no:'T-1',name:'Ayesha',designation:'Teacher',department:'A',joined_on:back(60)})).id,row=async()=>(await get('/api/salaries?month='+month)).staff[0];
 const person=(x={})=>send('/api/salaries/person',{staff_id:f,month,salary:30000,absent_days:0,deduction:0,extra:0,note:'',...x});ok(await person(),200);
 await t.test('it waits for the director, and counts only after approval',async()=>{
  const key=id(),b={staff_id:f,amount:20000,account:'cash',request_id:key},r=ok(await send('/api/salaries/advance',b));assert.equal(r.status,'pending');assert.equal(ok(await send('/api/salaries/advance',b),200).replayed,true);assert.equal((await row()).advance,0);
  const q=(await get('/api/requests','admin2')).waiting;assert.equal(q.length,1);assert.equal(q[0].title,'Salary advance');assert.equal(q[0].amount,20000);
  ok(await send('/api/finance/approvals/'+r.id+'/decision',{decision:'approved',reason:'Wedding'},'admin2'));assert.equal((await get('/api/cashbook')).closing,-20000);assert.match((await get('/api/cashbook')).rows[0].text,/Salary advance for Ayesha/);assert.equal((await get('/api/expenses?month='+month)).total,0,'not mixed with school expenses');
 });
 await t.test('half the salary at most unless the office changes it',async()=>{
  let p=await row();assert.deepEqual([p.advance_left,p.advance,p.net],[20000,15000,15000]);assert.equal((await person({advance:20001})).status,400);ok(await person({advance:5000,absent_days:2,deduction:2000,extra:1000}),200);
  p=await row();assert.equal(p.net,24000);assert.equal(p.deduction,2000);
 });
 await t.test('the list takes it back once, and the accounts agree',async()=>{
  const l=ok(await send('/api/salaries/send',{month,request_id:id(),total:24000}));const line=one('SELECT basic,deduction,advance,extra,net FROM salary_lines');assert.deepEqual({...line},{basic:30000,deduction:7000,advance:5000,extra:1000,net:24000});assert.match((await get('/api/requests','admin2')).waiting[0].detail,/5,000 of advances returned/);
  assert.equal(one('SELECT balance b FROM staff_advance_balances').b,15000);ok(await send('/api/salaries/'+l.id+'/decision',{decision:'approved',reason:'Approved'},'admin2'));const p=await row();ok(await send('/api/salaries/pay',{owed_id:p.owed_id,account:'cash',request_id:id()}));
  const c=await get('/api/cashbook');assert.equal(c.closing,-44000);assert.ok(c.rows.some(r=>r.text==='Salary of Ayesha'&&r.amount===-24000&&r.who==='admin1'));const s=(await call('admin2','GET','/api/finance/report?month='+month)).data.summary;assert.equal(s.debit,s.credit);assert.equal(s.reconciled,true);
  const o=await get('/api/staff/'+f+'/overview');assert.equal(o.advance_left,15000);assert.equal(o.history[0].net,24000);assert.equal(o.history[0].paid_on,today);assert.equal(o.advances[0].status,'approved');
 });
 await t.test('a cancelled advance is no longer owed, and a list cannot take back more than is left',async()=>{
  const b=ok(await send('/api/salaries/advance',{staff_id:f,amount:1000,account:'cash',request_id:id()},'admin2'));assert.equal(b.status,'approved');assert.equal(one('SELECT balance b FROM staff_advance_balances').b,16000);
  ok(await send('/api/finance/approvals',{request_id:id(),kind:'voucher_reverse',payload:{target_id:b.id,posted_on:today,reason:'Not taken'}},'admin2'));assert.equal(one('SELECT balance b FROM staff_advance_balances').b,15000);
  const x=id();db.prepare('INSERT INTO salary_sheets VALUES(?,?,?,?,?)').run(x,S,'2026-01','admin1','x');assert.throws(()=>db.prepare('INSERT INTO salary_lines VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id(),S,x,f,'A','T',30000,0,16000,0,14000,'',16000),/advance that is left/);
 });
});
test('the staff register: everyone at once, one change, and the cut follows',async()=>{
 const {call,one,ok,send,get}=await school(),f=[];for(const n of ['Ayesha','Bilal'])f.push(ok(await send('/api/staff',{staff_no:n,name:n,designation:'Teacher',department:'A',joined_on:today})).id);
 const mark=(entries,who='admin1',day=today)=>send('/api/staff/register',{day,entries},who);assert.equal(ok(await mark(f.map(staff_id=>({staff_id,status:'Present'})))).saved,2);assert.equal(ok(await mark([{staff_id:f[0],status:'Present'}]),200).saved,0);
 assert.equal(ok(await mark([{staff_id:f[1],status:'Absent'}])).saved,1);assert.equal(one('SELECT COUNT(*) n FROM hr_attendance_events').n,3,'the first mark stays in the history');
 ok(await send('/api/salaries/person',{staff_id:f[1],month,salary:30000,absent_days:1,deduction:1000,extra:0,note:''}),200);ok(await send('/api/salaries/person',{staff_id:f[0],month,salary:30000,absent_days:0,deduction:0,extra:0,note:''}),200);assert.deepEqual((await get('/api/salaries?month='+month)).staff.map(p=>p.net),[30000,29000]);
 assert.equal((await mark([{staff_id:f[0],status:'Absent'}],'teacher')).status,403);assert.equal((await mark([{staff_id:f[0],status:'Absent'}],'accountant')).status,403);assert.equal((await mark([{staff_id:f[0],status:'Absent'},{staff_id:f[0],status:'Late'}])).status,400);assert.equal((await mark([{staff_id:f[0],status:'Absent'}],'admin1','2999-01-01')).status,400);assert.ok((await mark([{staff_id:f[0],status:'Absent'}],'foreign')).status>=400);assert.equal((await call('admin1','GET','/api/hr?date='+today+'&month='+month+'&offset=0&leave_offset=0')).status,200);
});
