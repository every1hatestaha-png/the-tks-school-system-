// The director decides everything that changes money. The administrator does the daily work and cannot get around that.
import test from 'node:test';
import assert from 'node:assert/strict';
import {start,emptyDatabase,migrate,S,today,month} from './harness.mjs';
const id=()=>crypto.randomUUID(),back=n=>new Date(Date.parse(today)-n*86400000).toISOString().slice(0,10);
// admin2 is the director, admin1 the administrator.
async function school(){
 const kit=await start(),{db,call}=kit,one=(q,...a)=>db.prepare(q).get(...a),ok=(r,s=201)=>{assert.equal(r.status,s,JSON.stringify(r.data));return r.data};
 db.prepare('INSERT INTO approval_policy VALUES(?,1,0)').run(S);db.prepare('INSERT INTO school_director VALUES(?,?)').run(S,'admin2');
 const send=(path,body,who='admin1')=>call(who,'POST',path,body),finance=(kind,payload,who)=>send('/api/finance/approvals',{request_id:id(),kind,payload},who);
 const requests=async who=>(await call(who,'GET','/api/requests')).data,person=async(name,no)=>ok(await send('/api/staff',{staff_no:no,name,designation:'Teacher',department:'Academic',joined_on:back(60)})).id;
 return {...kit,one,ok,send,finance,requests,person};
}
test('money waits for the director',async t=>{
 const {db,call,one,ok,send,finance,requests}=await school();ok(await send('/api/challans/generate',{month,due_date:month+'-28'}));
 const bill=(await call('admin1','GET','/api/challans?month='+month)).data[0];
 await t.test('the session says who the director is',async()=>{const d=(await call('admin2','GET','/api/me')).data.user,a=(await call('admin1','GET','/api/me')).data.user;assert.deepEqual([d.is_director,d.has_director,a.is_director,a.has_director],[1,1,0,1])});
 await t.test('a cancelled receipt stays paid until the director agrees',async()=>{
  ok(await send('/api/challans/'+bill.id+'/payments',{amount:5000,paid_on:today,method:'Cash',reference:'',request_id:id()}));const paid=one('SELECT id FROM payments').id;
  const r=ok(await finance('receipt_reverse',{target_id:paid,posted_on:today,reason:'Entered twice'}));assert.equal(r.status,'pending');assert.equal(one('SELECT COUNT(*) n FROM finance_payment_reversals').n,0);
  assert.equal((await send('/api/finance/approvals/'+r.id+'/decision',{decision:'approved',reason:'Mine'})).status,403);
  assert.throws(()=>db.prepare('INSERT INTO finance_approval_decisions VALUES(?,?,?,?,?,?)').run(S,r.id,'approved','Direct','admin1',new Date().toISOString()),/director must decide/);
  const seen=(await requests('admin2')).waiting;assert.equal(seen.length,1);assert.equal(seen[0].title,'Cancel a fee receipt');assert.equal(seen[0].amount,5000);assert.ok(seen[0].can_decide);assert.match(seen[0].detail,/Student 0.*Entered twice/);
  const mine=(await requests('admin1')).waiting[0];assert.equal(mine.can_decide,false);assert.equal(mine.can_withdraw,true);
  ok(await send('/api/finance/approvals/'+r.id+'/decision',{decision:'rejected',reason:'Not a mistake'},'admin2'));assert.equal((await requests('admin1')).answered[0].answer,'Not a mistake');assert.equal(one('SELECT COUNT(*) n FROM finance_payment_reversals').n,0);
 });
 await t.test('discounts, monthly fees, extra fees and expenses wait too, and the admin can take them back',async()=>{
  const r=ok(await send('/api/controls',{kind:'student_concession',target_id:'s1',new_value:5000,reason:'Need'}));assert.equal(r.pending_approval,true);assert.equal(one("SELECT concession c FROM students WHERE id='s1'").c,0);
  assert.equal((await send('/api/controls/'+r.id+'/decision',{decision:'approved',reason:'Mine'})).status,403);assert.equal((await send('/api/controls/decisions',{ids:[r.id],decision:'approved',reason:'Mine'})).status,403);
  ok(await send('/api/controls/'+r.id+'/decision',{decision:'approved',reason:'Checked'},'admin2'));assert.equal(one("SELECT concession c FROM students WHERE id='s1'").c,5000);
  ok(await call('admin1','PATCH','/api/classes/c1',{monthly_fee:1000,capacity:500,room:'R',reason:'Less'}),200);assert.equal(one("SELECT monthly_fee f FROM classes WHERE id='c1'").f,5000);
  const plan=ok(await send('/api/fees/plans',{head:'Lab fee',audience:'school',amount:100,from_month:month,reason:'Lab'}));assert.equal((await send('/api/fees/plans/'+plan.id+'/decision',{decision:'approved',reason:'Mine'})).status,403);
  const e=ok(await finance('voucher',{posted_on:today,debit_account:'supplies',credit_account:'cash',amount:900,description:'Paper',reference:''}));assert.equal(e.status,'pending');assert.equal(one('SELECT COUNT(*) n FROM finance_vouchers').n,0);
  let list=(await call('admin1','GET','/api/expenses?month='+month)).data;assert.equal(list.total,0);assert.deepEqual(list.rows.map(x=>[x.description,x.status]),[['Paper','pending']]);
  ok(await send('/api/finance/approvals/'+e.id+'/decision',{decision:'approved',reason:'Fine'},'admin2'));list=(await call('admin1','GET','/api/expenses?month='+month)).data;assert.equal(list.total,900);
  const titles=(await requests('admin2')).waiting.map(x=>x.title);assert.deepEqual(titles.sort(),['Change a monthly fee','New fee: Lab fee']);
  ok(await send('/api/fees/plans/'+plan.id+'/decision',{decision:'withdrawn',reason:'Not needed'}));assert.equal((await call('admin2','GET','/api/requests?count=1')).data.waiting,1);
 });
 await t.test('an accountant cannot be approved by the admin either',async()=>{
  const e=ok(await finance('voucher',{posted_on:today,debit_account:'rent',credit_account:'cash',amount:100,description:'Rent',reference:''},'accountant'));assert.equal((await send('/api/finance/approvals/'+e.id+'/decision',{decision:'approved',reason:'Ok then'})).status,403);
  assert.equal((await send('/api/finance/approvals/'+e.id+'/decision',{decision:'rejected',reason:'No need'})).status,403);ok(await send('/api/finance/approvals/'+e.id+'/decision',{decision:'rejected',reason:'No need'},'admin2'));
 });
 await t.test('a cash count that matches is done; one that does not goes to the director',async()=>{
  const count=async(notes,day)=>{const e=(await call('admin1','GET','/api/finance/cash?day='+day)).data.expected;return {e,r:await send('/api/finance/cash',{request_id:id(),day,expected:e,notes,note:'Short by some'})}};
  const a=await count({10:1},today);ok(a.r);const c=one('SELECT id,status FROM finance_cash_status');assert.equal(c.status,'submitted');assert.equal((await send('/api/finance/cash/'+c.id+'/decision',{decision:'confirmed',reason:'It is fine'})).status,403);
  assert.throws(()=>db.prepare('INSERT INTO finance_cash_decisions VALUES(?,?,?,?,?,?)').run(S,c.id,'confirmed','Direct insert','admin1',new Date().toISOString()),/director must decide/);
  assert.ok((await requests('admin2')).waiting.some(x=>x.type==='cash'&&x.can_decide));ok(await send('/api/finance/cash/'+c.id+'/decision',{decision:'rejected',reason:'Count again'},'admin2'));
  const exact={};let left=a.e;for(const n of [5000,1000,500,100,50,20,10,1]){const k=Math.floor(left/n);if(k)exact[n]=k;left-=k*n}ok((await count(exact,today)).r);assert.equal(one("SELECT COUNT(*) n FROM finance_cash_status WHERE status='confirmed'").n,1);
 });
 await t.test('daily work still takes effect at once',async()=>{
  const e=ok(await send('/api/exams',{name:'Mid term',term:'Term 1',class_id:'c1',date:today,subjects:[{name:'English',total:50}]})).id,d=(await call('admin1','GET','/api/exams/'+e)).data;
  ok(await send('/api/exams/'+e+'/marks',{entries:d.students.map(s=>({student_id:s.id,subject_id:d.subjects[0].id,obtained:30}))}),200);ok(await send('/api/exams/'+e+'/submit',{note:''}));assert.equal(one('SELECT published p FROM exams WHERE id=?',e).p,1);
  ok(await send('/api/comms/messages',{request_id:id(),kind:'notice',audience:'staff',title:'Meeting',body:'At 9 am.',ack_required:false}));assert.equal(one('SELECT status s FROM comm_message_status').s,'published');
 });
 await t.test('what the director enters needs nobody else',async()=>{ok(await send('/api/controls',{kind:'student_concession',target_id:'s3',new_value:500,reason:'Sibling'},'admin2'));assert.equal(one("SELECT concession c FROM students WHERE id='s3'").c,500);assert.equal(ok(await finance('voucher',{posted_on:today,debit_account:'rent',credit_account:'bank',amount:10,description:'Rent',reference:''},'admin2')).status,'approved')});
});
test('the director account is out of reach',async()=>{
 const {db,call,one,ok,send}=await school(),patch=(who,target,b)=>call(who,'PATCH','/api/admin/accounts/'+target,b);
 for(const b of [{active:false,reason:'Remove'},{action:'reset',reason:'Forgot'},{action:'revoke_sessions'}])assert.equal((await patch('admin1','admin2',b)).status,403,JSON.stringify(b));
 assert.throws(()=>db.exec("UPDATE users SET active=0 WHERE id='admin2'"),/protected|constraint/);assert.throws(()=>db.exec("UPDATE users SET role='teacher' WHERE id='admin2'"),/constraint/);
 assert.throws(()=>db.exec("UPDATE school_director SET user_id='admin1'"),/cannot be changed/);assert.throws(()=>db.exec('DELETE FROM school_director'),/cannot be changed/);
 assert.throws(()=>db.prepare('INSERT INTO control_requests VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(id(),S,'account_reset','admin2',null,null,null,'x'.repeat(200),'Direct request','admin1',new Date().toISOString()),/constraint/);
 assert.equal((await send('/api/admin/accounts',{role:'admin',email:'x@demo.invalid',name:'X',reason:'Another'})).status,409);
 // The director can give the administrator a new password, which nobody could do before.
 const r=ok(await patch('admin2','admin1',{action:'reset',reason:'Forgot it'}));assert.ok(r.temporary_password);assert.equal(one('SELECT COUNT(*) n FROM account_activations').n,0);assert.equal((await call('admin1','GET','/api/me')).status,401);
 // The director can replace the administrator.
 ok(await patch('admin2','admin1',{active:false,reason:'Left the school'}));const n=ok(await send('/api/admin/accounts',{role:'admin',email:'new@demo.invalid',name:'New Admin',reason:'Replacement'},'admin2'));assert.equal(one('SELECT active a FROM users WHERE id=?',n.id).a,1);
 assert.equal((await send('/api/admin/accounts',{role:'admin',email:'more@demo.invalid',name:'More',reason:'One more'},'admin2')).status,409);
});
test('an accountant login asked for by the admin works with its password after the director approves',async()=>{
 const {call,one,ok,send,requests}=await school(),r=ok(await send('/api/admin/accounts',{role:'accountant',email:'cash2@demo.invalid',name:'Cash Two',reason:'Counter'}));assert.equal(r.pending_approval,true);
 assert.equal((await send('/api/login',{email:'cash2@demo.invalid',password:r.temporary_password},'cash2')).status,401);
 const q=(await requests('admin2')).waiting[0];assert.equal(q.title,'New login');const d=ok(await send('/api/controls/'+q.id+'/decision',{decision:'approved',reason:'Known person'},'admin2'));assert.equal(d.activation_code,undefined);assert.equal(one('SELECT COUNT(*) n FROM account_activations').n,0);
 ok(await send('/api/login',{email:'cash2@demo.invalid',password:r.temporary_password},'cash2'),200);assert.equal((await call('cash2','GET','/api/me')).status,200);
});
test('salaries: one list, one approval, then pay each person',async t=>{
 const {db,call,one,ok,send,requests,person}=await school(),ayesha=await person('Ayesha Demo','T-1'),bilal=await person('Bilal Demo','T-2'),hira=await person('Hira Demo','T-3');
 const get=async(who='admin1')=>ok(await call(who,'GET','/api/salaries?month='+month),200),set=(staff_id,b={})=>send('/api/salaries/person',{staff_id,month,salary:30000,absent_days:0,deduction:0,extra:0,note:'',...b}),of=async x=>(await get()).staff.find(p=>p.staff_id===x);
 await t.test('each salary is entered once, and absence is suggested from the staff register',async()=>{
  assert.deepEqual((await get()).staff.map(p=>p.status),['unset','unset','unset']);
  ok(await set(ayesha),200);db.prepare("INSERT INTO hr_attendance_events(id,school_id,staff_id,day,status,prior_id,request_key,reason,actor_id,created_at) VALUES(?,?,?,?,'Absent',NULL,?,'Register','admin1',?)").run(id(),S,ayesha,today,id(),new Date().toISOString());
  ok(await set(bilal,{salary:30000,absent_days:2,deduction:2000,note:'Two days'}),200);const b=await of(bilal);assert.equal(b.net,28000);assert.equal(b.status,'ready');
  for(const bad of [{salary:0},{salary:-5},{salary:1.5},{deduction:40000},{absent_days:32}])assert.equal((await set(hira,bad)).status,400,JSON.stringify(bad));
 });
 let sheet;
 await t.test('sending the list owes nothing yet',async()=>{
  assert.equal((await send('/api/salaries/send',{month,request_id:id(),total:1})).status,409);const key=id();sheet=ok(await send('/api/salaries/send',{month,request_id:key,total:58000}));assert.equal(sheet.status,'pending');assert.equal(sheet.people,2);
  assert.equal(ok(await send('/api/salaries/send',{month,request_id:key,total:58000}),200).replayed,true);assert.equal(one('SELECT COUNT(*) n FROM finance_operations').n,0);assert.equal((await set(ayesha,{salary:90000})).status,409);
  assert.equal((await send('/api/salaries/'+sheet.id+'/decision',{decision:'approved',reason:'Mine'})).status,403);assert.throws(()=>db.prepare('INSERT INTO salary_decisions VALUES(?,?,?,?,?,?)').run(sheet.id,S,'approved','Direct','admin1','x'),/director must decide/);assert.throws(()=>db.exec('UPDATE salary_lines SET net=net'),/immutable/);
 });
 await t.test('the director sees every person and can reject it',async()=>{
  const r=(await requests('admin2')).waiting[0];assert.equal(r.amount,58000);assert.match(r.detail,/2 people.*2,000 cut from Bilal Demo/);assert.deepEqual(r.lines.map(l=>[l.name,l.net,l.before]),[['Ayesha Demo',30000,null],['Bilal Demo',28000,null]]);
  ok(await send('/api/salaries/'+sheet.id+'/decision',{decision:'rejected',reason:'Bilal was present'},'admin2'));assert.equal((await get()).rejected.reason,'Bilal was present');assert.equal(one('SELECT COUNT(*) n FROM finance_operations').n,0);
  ok(await set(bilal),200);sheet=ok(await send('/api/salaries/send',{month,request_id:id(),total:60000}));
 });
 await t.test('approval lets the office pay each person once',async()=>{
  ok(await send('/api/salaries/'+sheet.id+'/decision',{decision:'approved',reason:'Approved'},'admin2'));const a=await of(ayesha);assert.equal(a.status,'approved');assert.equal(a.balance,30000);
  const key=id(),pay={owed_id:a.owed_id,account:'cash',request_id:key};assert.equal(ok(await send('/api/salaries/pay',pay,'accountant')).status,'approved');assert.equal(ok(await send('/api/salaries/pay',pay,'accountant'),200).replayed,true);
  assert.equal((await send('/api/salaries/pay',{...pay,request_id:id()})).status,409);assert.equal((await of(ayesha)).status,'paid');assert.equal((await of(bilal)).status,'approved');
  assert.equal(one("SELECT SUM(amount) n FROM finance_cash_book").n,-30000);const s=(await call('admin2','GET','/api/finance/report?month='+month)).data.summary;assert.equal(s.debit,s.credit);assert.equal(s.reconciled,true);
 });
 await t.test('somebody added later goes on a second list, and nobody twice',async()=>{
  ok(await set(hira,{salary:20000}),200);const r=ok(await send('/api/salaries/send',{month,request_id:id(),total:20000}));assert.equal(r.people,1);assert.match((await requests('admin2')).waiting[0].detail,/1 person/);
  assert.throws(()=>db.prepare('INSERT INTO salary_lines VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id(),S,r.id,ayesha,'A','T',1,0,0,0,1,'',0),/already on a list/);
  ok(await send('/api/salaries/'+r.id+'/decision',{decision:'withdrawn',reason:'Wait a bit'}));assert.equal((await of(hira)).status,'ready');
 });
 await t.test('the home page and the activity list show it in plain words',async()=>{
  const h=ok(await call('admin2','GET','/api/home?month='+month),200);assert.equal(h.spent,30000);assert.equal(h.cash,-30000);assert.equal(h.waiting,0);
  const text=ok(await call('admin2','GET','/api/activity'),200).rows.map(r=>r.who+': '+r.text).join('\n');for(const x of ['accountant: Paid the salary of Ayesha Demo','admin2: Approved: ','admin1: Sent the ','admin1: Added staff Ayesha Demo'])assert.ok(text.includes(x),x+'\n'+text);
  for(const who of ['teacher','parent'])for(const p of ['home','requests','salaries','expenses','activity'])assert.ok([401,403].includes((await call(who,'GET','/api/'+p)).status),who+p);assert.equal((await call('accountant','GET','/api/activity')).status,403);assert.deepEqual((await call('foreign','GET','/api/salaries')).data.staff,[]);
 });
});
test('a salary approved on its own cannot be paid again through a list',async()=>{
 const {ok,send,finance,person,one}=await school(),s=await person('Ayesha Demo','T-1'),old=ok(await finance('voucher',{workflow:'salary_accrue',target_id:s,period:month,posted_on:today,amount:30000,reference:'',reason:'Old way'}));
 ok(await send('/api/salaries/person',{staff_id:s,month,salary:30000,absent_days:0,deduction:0,extra:0,note:''}),200);const list=ok(await send('/api/salaries/send',{month,request_id:id(),total:30000}));
 ok(await send('/api/finance/approvals/'+old.id+'/decision',{decision:'approved',reason:'Approved'},'admin2'));const r=await send('/api/salaries/'+list.id+'/decision',{decision:'approved',reason:'Approved'},'admin2');assert.equal(r.status,409);assert.match(r.data.error,/Ayesha Demo already has a salary/);assert.equal(one('SELECT COUNT(*) n FROM finance_operations').n,1);
});
test('a school without a director keeps the two-person rule for salaries',async()=>{
 const {db,call}=await start(),send=(p,b,who='admin1')=>call(who,'POST',p,b);const s=(await send('/api/staff',{staff_no:'T-1',name:'Ayesha Demo',designation:'Teacher',department:'Academic',joined_on:back(60)})).data.id;
 assert.equal((await send('/api/salaries/person',{staff_id:s,month,salary:1000,absent_days:0,deduction:0,extra:0,note:''})).status,200);const r=await send('/api/salaries/send',{month,request_id:id(),total:1000});assert.equal(r.data.status,'pending',JSON.stringify(r.data));
 assert.equal((await send('/api/salaries/'+r.data.id+'/decision',{decision:'approved',reason:'Mine'})).status,403);assert.equal((await send('/api/salaries/'+r.data.id+'/decision',{decision:'approved',reason:'Checked'},'admin2')).status,201);assert.equal(db.prepare('SELECT COUNT(*) n FROM finance_obligation_balances').get().n,1);
});
test('on staging the second administrator becomes the director, and other schools stay as they are',()=>{
 const prepare=second=>{const db=emptyDatabase(10);db.exec("INSERT INTO schools VALUES('demo-tks','Synthetic','Main','2026–27',1);INSERT INTO schools VALUES('qa-tks','QA','Main','2026–27',1)");const add=(...v)=>db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?,NULL,?)').run(...v);add('u-admin','demo-tks','a@x','Demo admin','admin','x',1);if(second)add('b2','demo-tks','b@x','Second administrator','admin','x',1);add('z0','demo-tks','z@x','Old admin','admin','x',0);add('q1','qa-tks','q@x','QA','admin','x',1);migrate(db,11,11);return db};
 const db=prepare(true);assert.deepEqual(db.prepare('SELECT user_id u FROM school_director').all().map(r=>r.u),['b2']);assert.equal(db.prepare("SELECT name n FROM users WHERE id='b2'").get().n,'Demo director');
 assert.equal(prepare(false).prepare('SELECT COUNT(*) n FROM school_director').get().n,0);
});
