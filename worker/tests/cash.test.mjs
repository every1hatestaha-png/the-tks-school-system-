// Daily cash closing: the ledger says what should be there, one person counts, another confirms.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as id} from 'node:crypto';
import {start,emptyDatabase,migrate,today} from './harness.mjs';
const back=n=>new Date(Date.parse(today)-n*864e5).toISOString().slice(0,10);
async function school(){
 const kit=await start(),{db,call,ins}=kit,cols=db.prepare("SELECT name FROM pragma_table_info('payments')").all().map(c=>c.name);let n=0;
 const pay=(amount,on,method='Cash')=>{const i=n++,m=on.slice(0,7);ins('challans','h'+i,'S1','s'+i,'c1','N'+i,m,m+'-28',5000,0,m+'-01T00:00:00.000Z');const v={id:'r'+i,school_id:'S1',challan_id:'h'+i,receipt_no:'R'+i,amount,paid_on:on,method,reference:'',collected_by:'accountant',created_at:on+'T00:00:00.000Z',request_id:id(),request_key:id()};ins('payments',...cols.map(c=>v[c]??null))};
 const view=async(day=today,who='accountant')=>(await call(who,'GET','/api/finance/cash?day='+day)).data;
 const count=(day,expected,notes,x={},who='accountant')=>call(who,'POST','/api/finance/cash',{request_id:id(),day,expected,notes,note:'',...x});
 const decide=(cid,decision,reason='',who='admin1')=>call(who,'POST','/api/finance/cash/'+cid+'/decision',{decision,reason});
 return {...kit,pay,view,count,decide};
}
test('cash is counted, compared with the ledger and confirmed by a second person',async t=>{
 const {db,call,pay,view,count,decide}=await school();pay(3000,back(2));pay(1500,today);pay(4000,today,'Bank transfer');let first;
 await t.test('the day shows opening, received and expected cash only',async()=>{
  const v=await view();assert.deepEqual([v.opening,v.money_in,v.money_out,v.expected],[3000,1500,0,4500]);assert.deepEqual(v.lines,[{kind:v.lines[0].kind,person:'accountant',entries:1,money_in:1500,money_out:0}]);
  assert.equal((await view(back(2))).expected,3000);assert.equal((await view(back(3))).expected,0);assert.deepEqual(v.missed,[],'nothing is missing before the first count');
  assert.equal((await call('teacher','GET','/api/finance/cash')).status,403);assert.equal((await call('parent','GET','/api/finance/cash')).status,403);assert.equal((await view(today,'foreign')).expected,0);
  assert.equal((await call('accountant','GET','/api/finance/cash?day='+back(-1))).status,400);
 });
 await t.test('wrong input is refused',async()=>{
  for(const notes of [null,[],{7:1},{'05000':1},{1000:-1},{1000:1.5},{1000:'2'}])assert.equal((await count(back(2),3000,notes)).status,400,JSON.stringify(notes));
  assert.match((await count(back(2),2999,{1000:3})).data.error,/while you were counting/);assert.match((await count(back(2),3000,{1000:2})).data.error,/does not match/);assert.equal((await count(back(2),3000,{1000:3},{},'teacher')).status,403);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM finance_cash_counts').get().n,0);
 });
 await t.test('a matching count is saved once and needs another administrator',async()=>{
  first=id();const r=await count(back(2),3000,{1000:2,500:1,100:4,1:100},{request_id:first});assert.equal(r.status,201,JSON.stringify(r.data));assert.equal(r.data.difference,0);
  assert.equal((await count(back(2),3000,{1000:2,500:1,100:4,1:100},{request_id:first})).data.replayed,true);assert.equal((await count(back(2),3000,{1000:3},{request_id:first})).status,409);assert.match((await count(back(2),3000,{1000:3})).data.error,/already counted/);
  assert.equal((await call('admin1','GET','/api/finance/cash/waiting')).data.waiting,1);assert.equal((await call('accountant','GET','/api/finance/cash/waiting')).data.waiting,0);
  assert.equal((await decide(first,'confirmed','','accountant')).status,403);assert.equal((await decide(first,'confirmed','','foreign')).status,404);assert.equal((await decide(first,'confirmed')).status,201);
  assert.equal((await decide(first,'confirmed')).data.replayed,true);assert.equal((await decide(first,'rejected','Changed my mind')).status,409);
 });
 await t.test('a shortage needs a note from both people, and the person who counted cannot confirm',async()=>{
  const r=await count(today,4500,{1000:4},{note:'Rs. 500 missing'},'admin1');assert.equal(r.data.difference,-500);
  assert.equal((await decide(r.data.id,'confirmed','Looks fine','admin1')).status,403);assert.match((await decide(r.data.id,'confirmed','','admin2')).data.error,/what was decided/);
  assert.equal((await decide(r.data.id,'rejected','','admin2')).status,400);assert.equal((await decide(r.data.id,'rejected','Count again','admin2')).status,201);
  const again=await count(today,4500,{1000:4,500:1});assert.equal(again.status,201,JSON.stringify(again.data));assert.equal((await count(back(1),3000,{1000:3})).status,409,'an earlier day cannot be counted afterwards');
  const v=await view(),all=new Set([...v.counts,...(await view(back(2))).counts].map(c=>c.id));assert.equal(all.size,3,'the register shows one month, and two days ago can be last month');assert.equal(v.counts.find(c=>c.id===again.data.id).status,'submitted');assert.equal((await view(back(1))).later,true);
 });
 await t.test('a cash entry added later for a counted day is shown',async()=>{
  pay(700,back(2));const v=await view(back(2)),c=v.counts.find(x=>x.id===first);assert.equal(c.expected,3000);assert.equal(c.changed_later,700);assert.equal((await view()).expected,5200);
 });
 await t.test('the database keeps the rules by itself',()=>{
  const put=(...v)=>db.prepare('INSERT INTO finance_cash_counts VALUES(?,?,?,?,?,?,?,?,?)').run(...v),bad=/cash count is not valid|CHECK/;
  db.exec("INSERT INTO finance_cash_decisions SELECT school_id,id,'rejected','Test only','admin2','x' FROM finance_cash_status WHERE status='submitted'");
  for(const v of [['a','S1',today,'{"1000":5}',5000,5000,'','accountant','x'],['b','S1',today,'{"1000":5}',5200,5200,'','accountant','x'],['c','S1',today,'{"5000":1,"100":2}',5200,5200,'','teacher','x'],['d','S1',back(-1),'{"5000":1,"100":2}',5200,5200,'','accountant','x'],['e','S1',today,'{"1000":5}',5000,5200,'','accountant','x']])assert.throws(()=>put(...v),bad,v[0]);
  put('ok','S1',today,'{"5000":1,"100":2}',5200,5200,'','admin1','x');
  assert.throws(()=>db.exec("INSERT INTO finance_cash_decisions VALUES('S1','ok','confirmed','','admin1','x')"),/second person/);assert.throws(()=>db.exec("INSERT INTO finance_cash_decisions VALUES('S1','ok','confirmed','','accountant','x')"),/second person/);
  for(const sql of ['UPDATE finance_cash_counts SET counted=1','DELETE FROM finance_cash_counts','UPDATE finance_cash_decisions SET reason=1','DELETE FROM finance_cash_decisions'])assert.throws(()=>db.exec(sql),/immutable/);
 });
});
test('days without a count and cash requests waiting for approval are listed',async()=>{
 const {pay,view,count,call}=await school(),same=d=>d.slice(0,7)===today.slice(0,7);if(!same(back(3)))return;
 pay(100,back(3));pay(200,back(1));assert.equal((await count(back(3),100,{100:1})).status,201);assert.deepEqual((await view()).missed,[back(1)]);
 const r=await call('accountant','POST','/api/finance/approvals',{request_id:id(),kind:'voucher',payload:{posted_on:today,debit_account:'supplies',credit_account:'cash',amount:50,description:'Chalk',reference:''}});assert.ok(r.status<300,JSON.stringify(r.data));
 assert.equal((await view()).pending,1);assert.equal((await view()).expected,300);
 await call('admin1','POST','/api/finance/approvals/'+r.data.id+'/decision',{decision:'approved',reason:'Fine'});const v=await view();assert.deepEqual([v.pending,v.expected,v.money_out],[0,250,50]);
});
test('an existing database gains daily cash without changing its ledger',()=>{
 const db=emptyDatabase(8);db.exec("INSERT INTO schools VALUES('S1','Synthetic','Main','2026–27',1)");migrate(db,9,9);assert.equal(db.prepare('SELECT COUNT(*) n FROM finance_cash_book').get().n,0);assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
});
test('the logo is served and used on every page and paper',async()=>{
 const {call}=await start({only:['admin1']}),app=(await call(null,'GET','/app.js')).data,url=app.match(/\/logo\.svg\?v=[a-f0-9]{24}/)?.[0];assert.ok(url);assert.equal(app.includes('"/logo.svg"'),false);
 const r=await call(null,'GET',url);assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'image/svg+xml; charset=utf-8');assert.match(r.headers.get('cache-control'),/immutable/);
});
