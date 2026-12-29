// Phase 4: several fee types on one challan, two-person fee plans, and billing before the month starts.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as id} from 'node:crypto';
import {start,emptyDatabase,migrate,today,month} from './harness.mjs';
const add=(m,n)=>new Date(Date.UTC(+m.slice(0,4),+m.slice(5)-1+n,1)).toISOString().slice(0,7);
const next=add(month,1),after=add(month,2);
const tools=call=>({
 plan:async(b,who='accountant')=>{const r=await call(who,'POST','/api/fees/plans',{audience:'school',from_month:month,reason:'Synthetic fee',...b});assert.equal(r.status,201,JSON.stringify(r.data));return r.data.id},
 decide:(pid,decision='approved',who='admin1')=>call(who,'POST','/api/fees/plans/'+pid+'/decision',{decision,reason:'Reviewed'}),
 bill:(m,cls,who='accountant')=>call(who,'POST','/api/challans/generate',{month:m,due_date:m+'-28',...(cls?{class_id:cls}:{})}),
 preview:async(m,cls='')=>(await call('accountant','GET','/api/challans/preview?month='+m+'&class_id='+cls)).data,
 list:async m=>(await call('accountant','GET','/api/challans?month='+m)).data,
 lines:async(ids,who='accountant')=>(await call(who,'GET','/api/challans/lines?ids='+ids)).data,
 balanced:async(...ms)=>{for(const m of ms){const r=await call('accountant','GET','/api/finance/report?month='+m);assert.equal(r.status,200);const s=r.data.summary;assert.equal(s.debit,s.credit,m);assert.equal(s.reconciled,true,m+' '+JSON.stringify(s))}},
});
const account=async(call,m,key)=>(await call('accountant','GET','/api/finance/report?month='+m)).data.accounts.find(a=>a.key===key);

test('several fees on one challan',async t=>{
 const {db,call}=await start(),{plan,decide,bill,preview,list,lines,balanced}=tools(call);let exam,bus;
 await t.test('a fee plan needs a second person before it is charged',async()=>{
  exam=await plan({head:'Exam fee',amount:1500,to_month:month},'admin1');
  bus=await plan({head:'Transport',audience:'students',targets:['s0','s1'],amount:3000});
  assert.equal((await preview(month)).lines.length,1);assert.equal((await preview(month)).pending_plans,2);
  for(const who of ['admin1','accountant'])assert.equal((await decide(exam,'approved',who)).status,403,who);
  assert.equal((await decide(exam,'approved','teacher')).status,403);assert.equal((await decide(exam,'approved','foreign')).status,404);
  assert.equal((await decide(exam,'approved','admin2')).status,201);assert.equal((await decide(bus)).status,201);
  assert.equal((await decide(bus,'rejected','admin2')).status,409);
 });
 await t.test('the preview equals what is issued, and the ledger agrees',async()=>{
  const p=await preview(month);assert.equal(p.students,12);assert.equal(p.total,12*5000+12*1500+2*3000);
  assert.deepEqual((await bill(month)).data,{created:12,skipped:0});assert.deepEqual((await bill(month)).data,{created:0,skipped:12});
  const cs=await list(month),c=cs.find(x=>x.student_id==='s0');assert.equal(cs.reduce((n,x)=>n+x.total,0),p.total);assert.equal(c.total,9500);
  assert.deepEqual((await lines(c.id)).map(l=>[l.name,l.amount]),[['Monthly tuition',5000],['Exam fee',1500],['Transport',3000]]);
  await balanced(month,next);assert.equal((await account(call,month,'fee-income')).credit,p.total);
 });
 await t.test('one time fees are charged once and monthly fees continue',async()=>{
  const p=await preview(next);assert.deepEqual(p.lines.map(l=>[l.name,l.students]),[['Monthly tuition',12],['Transport',2]]);
 });
 await t.test('a fee approved after the challans went out is added to the next one',async()=>{
  const fine=await plan({head:'Fine',audience:'students',targets:['s3'],amount:200,to_month:month});await decide(fine);
  await bill(next);const c=(await list(next)).find(x=>x.student_id==='s3');
  assert.deepEqual((await lines(c.id)).map(l=>[l.name,l.for_month,l.amount]),[['Monthly tuition',next,5000],['Fine',month,200]]);
  assert.deepEqual((await preview(after)).lines.map(l=>l.name),['Monthly tuition','Transport'],'never charged twice');await balanced(month,next,after);
 });
 await t.test('one student can leave a fee without changing the others',async()=>{
  const url='/api/fees/plans/'+bus+'/stop',b={target_id:'s0',last_month:next,reason:'Left the van'};
  const r=await call('accountant','POST',url,b);assert.equal(r.status,201);assert.equal((await call('accountant','POST',url,b)).status,409);
  assert.equal((await preview(after)).lines[1].students,2);assert.equal((await decide(r.data.id)).status,201);assert.equal((await preview(after)).lines[1].students,1);
  const all=await call('accountant','POST',url,{last_month:next,reason:'Van service ended'});await decide(all.data.id);assert.equal((await preview(after)).lines.length,1);
 });
 await t.test('bad input is refused',async()=>{
  const bad=async b=>(await call('accountant','POST','/api/fees/plans',{head:'Lab fee',audience:'school',amount:100,from_month:month,reason:'Synthetic fee',...b})).status;
  for(const b of [{amount:0},{amount:1.5},{amount:'100'},{head:'x'},{head:'Monthly Tuition'},{from_month:add(month,-1)},{from_month:add(month,13)},{from_month:next,to_month:month},{audience:'classes',targets:[]},{audience:'classes',targets:['c1','c1']},{audience:'all'},{reason:''}])assert.equal(await bad(b),400,JSON.stringify(b));
  assert.equal(await bad({audience:'students',targets:['xs']}),404,'student of another school');assert.equal(await bad({audience:'classes',targets:['x1']}),404);
  await plan({head:'exam FEE',amount:10});assert.equal(db.prepare("SELECT COUNT(*) n FROM fee_heads WHERE lower(name)='exam fee'").get().n,1);
 });
 await t.test('parents see only their own lines and no plans',async()=>{
  const cs=await list(month),ids=cs.map(c=>c.id).join(','),mine=cs.find(c=>c.student_id==='s0').id;
  assert.deepEqual([...new Set((await lines(ids,'parent')).map(l=>l.challan_id))],[mine]);assert.deepEqual(await lines(ids,'foreign'),[]);
  for(const who of ['parent','teacher']){assert.equal((await call(who,'GET','/api/fees/plans')).status,403);assert.equal((await call(who,'GET','/api/challans/preview?month='+month)).status,403)}
  assert.equal((await call('teacher','GET','/api/challans/lines?ids='+mine)).status,403);assert.deepEqual((await call('foreign','GET','/api/fees/plans')).data.plans,[]);
 });
 await t.test('the database protects plans, lines and totals by itself',()=>{
  for(const x of ['fee_plans','fee_plan_targets','fee_plan_decisions','fee_plan_stops','challan_lines','billing_runs'])assert.throws(()=>db.exec('DELETE FROM '+x),/immutable/,x);
  assert.throws(()=>db.exec('UPDATE challan_lines SET amount=1'),/immutable/);
  const pid=db.prepare("SELECT id FROM fee_plan_status WHERE status='pending'").get().id,say=(...a)=>db.prepare('INSERT INTO fee_plan_decisions VALUES(?,?,?,?,?,?)').run(...a);
  assert.throws(()=>say(pid,'S1','approved','Same person','accountant','2026-01-01'),/second person/);assert.throws(()=>say(pid,'S2','approved','Other school','foreign','2026-01-01'),/decided|second/);
  db.exec('BEGIN');db.prepare('INSERT INTO challans VALUES(?,?,?,?,?,?,?,?,?,?)').run('r9-s0','S1','s0','c1','CH-T',after,after+'-10',5000,0,today);
  assert.throws(()=>db.prepare('INSERT INTO billing_runs VALUES(?,?,?,?,?,?,?,?,?)').run('r9','S1',after,after+'-10',null,1,5000,'admin1',today),/fee lines/);db.exec('ROLLBACK');
 });
});

test('billing and paying before the month starts',async t=>{
 const {db,call,mod}=await start(),{bill,list,balanced}=tools(call);let c;
 const pay=(x,b={})=>call('accountant','POST','/api/challans/'+x.id+'/payments',{amount:5000,paid_on:today,method:'Cash',request_id:id(),...b});
 const ask=async(kind,payload)=>{const r=await call('accountant','POST','/api/finance/approvals',{request_id:id(),kind,payload});return r.status!==201?r:call('admin1','POST','/api/finance/approvals/'+r.data.id+'/decision',{decision:'approved',reason:'Reviewed'})};
 await t.test('challans can be issued up to three months ahead, never for the past',async()=>{
  assert.equal((await bill(add(month,-1))).status,400);assert.equal((await bill(add(month,4))).status,400);
  assert.equal((await call('accountant','POST','/api/challans/generate',{month:next,due_date:month+'-28'})).status,400);
  assert.deepEqual((await bill(next)).data,{created:12,skipped:0});c=await list(next);
  assert.equal((await account(call,month,'fee-income')).closing,0,'income waits for its month');assert.equal((await account(call,next,'fee-income')).closing,-60000);
 });
 await t.test('money received early is an advance until the month starts',async()=>{
  assert.equal((await pay(c[0],{paid_on:add(month,-1)+'-01'})).status,400);
  assert.equal((await pay(c[0])).status,201);assert.equal((await pay(c[1],{method:'Bank transfer',amount:2000})).status,201);
  assert.equal((await account(call,month,'advances')).closing,-7000);assert.equal((await account(call,month,'cash')).closing,5000);assert.equal((await account(call,month,'receivable')).closing,0);
  assert.equal((await account(call,next,'advances')).closing,0);assert.equal((await account(call,next,'receivable')).closing,53000);await balanced(month,next,after);
 });
 await t.test('an early payment can be reversed in full, but not part refunded',async()=>{
  const p=db.prepare('SELECT id FROM payments WHERE challan_id=?').get(c[0].id).id;
  const part=await ask('voucher',{workflow:'fee_refund',target_id:p,posted_on:today,amount:100,account:'cash',reference:'R-1',reason:'Synthetic refund'});assert.equal(part.status,409);assert.match(part.data.error,/before its month/);
  const r=await ask('receipt_reverse',{target_id:p,posted_on:today,reason:'Synthetic mistake'});assert.equal(r.status,201,JSON.stringify(r.data));
  assert.equal((await account(call,month,'advances')).closing,-2000);assert.equal((await account(call,month,'cash')).closing,0);assert.equal((await account(call,next,'receivable')).closing,58000);await balanced(month,next);
 });
 await t.test('the monitors accept planned bills',async()=>{
  const db1={one:async(q,a=[])=>db.prepare(q).get(...a)??null,all:async(q,a=[])=>db.prepare(q).all(...a)},e=await mod.cutoverEvidence(db1,'S1');
  assert.deepEqual(e.issues,[]);assert.equal(e.checks.future_entries,0);assert.equal(e.snapshot.controls.advances,2000);
 });
});

test('old challans keep their amounts when the database is upgraded',()=>{
 const db=emptyDatabase(3),ins=(x,...v)=>db.prepare('INSERT INTO '+x+' VALUES('+v.map(()=>'?').join(',')+')').run(...v);
 ins('schools','S1','A','M','2026–27',1);ins('classes','c1','S1','G','A','R',30,5000);ins('students','s0','S1','c1','A1','One','G','1','active',500,'2026-01-01');
 ins('challans','old','S1','s0','c1','CH-1','2026-02','2026-02-10',5000,500,'2026-02-01T05:00:00.000Z');
 const book=()=>db.prepare('SELECT event_id,posted_on,debit_account,credit_account,amount FROM finance_journal ORDER BY event_id').all(),src=()=>db.prepare('SELECT * FROM finance_source_manifest ORDER BY event_id').all(),a=[book(),src()];
 migrate(db,4);assert.deepEqual([book(),src()],a);assert.equal(a[0].length,2);assert.equal(db.prepare('SELECT COUNT(*) n FROM challan_lines').get().n,0);
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('class fees follow the class a student was billed in',async()=>{
 const {db,call}=await start(),{plan,decide,bill,list,lines}=tools(call);await bill(month);
 db.exec("UPDATE students SET class_id='c2' WHERE id='s0'");
 await decide(await plan({head:'Lab fee',audience:'classes',targets:['c1'],amount:700}));await bill(next);
 const cs=await list(next),of=async s=>(await lines(cs.find(c=>c.student_id===s).id)).slice(1).map(l=>l.for_month);
 assert.deepEqual(await of('s0'),[month],'owes only the month spent in Grade 1');assert.deepEqual(await of('s2'),[next,month]);assert.deepEqual(await of('s1'),[]);
});

test('a month with early payments can be closed, and the money moves on the first day',async()=>{
 const {db,call,ins}=await start(),{balanced}=tools(call),a=add(month,-2),b=add(month,-1);
 ins('challans','e1','S1','s0','c1','CH-E1',b,b+'-10',5000,0,a+'-20T05:00:00.000Z');
 const cols=db.prepare('SELECT name FROM pragma_table_info(?)').all('payments').map(c=>c.name),row={id:'p1',school_id:'S1',challan_id:'e1',amount:5000,paid_on:a+'-25',method:'Cash',reference:'',receipt_no:'RCP-E1',request_key:id(),request_id:id(),created_by:'accountant',collected_by:'accountant',actor_id:'accountant',recorded_by:'accountant',created_at:a+'-25T05:00:00.000Z'};
 ins('payments',...cols.map(c=>{assert.ok(c in row,'payments.'+c);return row[c]}));
 await balanced(a,b,month);assert.equal((await account(call,a,'advances')).closing,-5000);assert.equal((await account(call,b,'advances')).closing,0);assert.equal((await account(call,b,'receivable')).closing,0);
 for(const m of [a,b]){
  const r=await call('accountant','POST','/api/finance/approvals',{request_id:id(),kind:'period_close',payload:{month:m,reason:'Reviewed month',confirm:true}});assert.equal(r.status,201,JSON.stringify(r.data));
  const d=await call('admin1','POST','/api/finance/approvals/'+r.data.id+'/decision',{decision:'approved',reason:'Reviewed'});assert.equal(d.status,201,JSON.stringify(d.data));
 }
 const r=await call('accountant','POST','/api/finance/approvals',{request_id:id(),kind:'voucher',payload:{workflow:'fee_refund',target_id:'p1',posted_on:today,amount:500,account:'cash',reference:'R-2',reason:'Synthetic refund'}});assert.equal(r.status,201,JSON.stringify(r.data));
 assert.equal((await call('admin1','POST','/api/finance/approvals/'+r.data.id+'/decision',{decision:'approved',reason:'Reviewed'})).status,201);await balanced(month);
});

test('a large school is billed in one step',async()=>{
 const {db,call}=await start({students:900}),{plan,decide,bill,preview,balanced}=tools(call);
 for(const [head,amount] of [['Exam fee',100],['Annual charges',200],['Transport',300]])await decide(await plan({head,amount}));
 const p=await preview(month);assert.equal(p.total,900*5600);assert.deepEqual((await bill(month)).data,{created:900,skipped:0});await balanced(month);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM challan_lines').get().n,3600);
});

test('no view or trigger has more than five UNION parts, the limit on D1',()=>{
 for(const o of emptyDatabase().prepare('SELECT name,sql FROM sqlite_master WHERE sql IS NOT NULL').all()){
  const depth=[1];for(const [w] of o.sql.replace(/'[^']*'/g,"''").matchAll(/[();]|\b(?:UNION|EXCEPT|INTERSECT)\b/g)){if(w==='(')depth.push(1);else if(w===')')depth.pop();else if(w===';')depth[depth.length-1]=1;else assert.ok(++depth[depth.length-1]<=5,o.name)}
 }
});
