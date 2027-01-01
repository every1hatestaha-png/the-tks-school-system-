// Controls present since release 0.30.0. Later phases must keep these green.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as id} from 'node:crypto';
import {start,today,month,PASSWORD} from './harness.mjs';
test('baseline controls',async t=>{
 const {db,call}=await start();let bills;
 await t.test('anonymous and cross-origin requests are refused',async()=>{
  assert.equal((await call(null,'GET','/api/students')).status,401);
  assert.equal((await call('admin1','POST','/api/classes',{}, {from:'https://evil.example'})).status,403);
 });
 await t.test('health check passes and responses carry security headers',async()=>{
  const r=await call(null,'GET','/health');assert.equal(r.status,200);assert.equal(r.data.release,'0.43.0');
  for(const h of ['content-security-policy','strict-transport-security','x-frame-options'])assert.ok(r.headers.get(h),h);
 });
 await t.test('challan generation is idempotent',async()=>{
  const body={month,due_date:month+'-28'};
  assert.deepEqual((await call('accountant','POST','/api/challans/generate',body)).data,{created:12,skipped:0});
  assert.deepEqual((await call('accountant','POST','/api/challans/generate',body)).data,{created:0,skipped:12});
  bills=(await call('accountant','GET','/api/challans?month='+month)).data;assert.equal(bills.length,12);
 });
 await t.test('payments replay safely and cannot exceed the balance',async()=>{
  const url='/api/challans/'+bills[0].id+'/payments',pay={amount:5000,paid_on:today,method:'Cash',request_id:id()};
  const first=await call('accountant','POST',url,pay),again=await call('accountant','POST',url,pay);
  assert.equal(first.status,201);assert.equal(again.status,200);assert.equal(again.data.receipt,first.data.receipt);
  assert.equal((await call('accountant','POST',url,{...pay,amount:1,request_id:id()})).status,409);
 });
 await t.test('finance needs a second person and stays balanced',async()=>{
  assert.equal((await call('accountant','POST','/api/finance/vouchers',{})).status,409);
  const r=await call('admin1','POST','/api/finance/approvals',{request_id:id(),kind:'fee_credit',payload:{target_id:bills[1].id,posted_on:today,amount:100,reason:'Synthetic credit'}});
  assert.equal(r.status,201);const url='/api/finance/approvals/'+r.data.id+'/decision',yes={decision:'approved',reason:'Reviewed'};
  assert.equal((await call('admin1','POST',url,yes)).status,403);
  assert.equal((await call('accountant','POST',url,yes)).status,403);
  assert.equal((await call('foreign','POST',url,yes)).status,404);
  assert.equal((await call('admin2','POST',url,yes)).status,201);
  const s=(await call('accountant','GET','/api/finance/report?month='+month)).data.summary;
  assert.equal(s.reconciled,true);assert.equal(s.debit,s.credit);
 });
 await t.test('issued bills and payments cannot be edited or deleted in the database',()=>{
  for(const sql of ['UPDATE challans SET gross=1','DELETE FROM challans','UPDATE payments SET amount=1','DELETE FROM payments','DELETE FROM audit'])assert.throws(()=>db.exec(sql),/immutable/,sql);
 });
 await t.test('another school cannot read or change records',async()=>{
  assert.equal((await call('foreign','GET','/api/challans/'+bills[0].id+'/payments')).status,404);
  assert.equal((await call('foreign','PATCH','/api/students/s1',{name:'x',guardian:'y',roll:'1',concession:0})).status,404);
  assert.deepEqual((await call('foreign','GET','/api/students')).data.map(x=>x.id),['xs']);
 });
 await t.test('each role sees only its own area',async()=>{
  assert.deepEqual((await call('parent','GET','/api/students')).data.map(x=>x.id),['s0']);
  assert.equal((await call('parent','GET','/api/finance/report?month='+month)).status,403);
  assert.ok((await call('teacher','GET','/api/challans?month='+month)).data.every(x=>x.class_id==='c1'));
  assert.equal((await call('accountant','GET','/api/audit')).status,403);
  const seen=(await call('teacher','GET','/api/students')).data;assert.ok(seen.length&&seen.every(x=>x.class_id==='c1'&&!('guardian' in x)));
 });
 await t.test('a disabled account loses its open session at once',async()=>{
  assert.equal((await call('admin1','PATCH','/api/admin/accounts/parent',{active:false})).status,200);
  assert.equal((await call('parent','GET','/api/me')).status,401);
 });
 await t.test('repeated bad passwords are slowed down',async()=>{
  let last;for(let i=0;i<9;i++)last=await call(null,'POST','/api/login',{email:'teacher@demo.invalid',password:'wrong'},{ip:'203.0.113.5'});
  assert.equal(last.status,429);
  assert.equal((await call(null,'POST','/api/login',{email:'teacher@demo.invalid',password:PASSWORD},{ip:'10.0.0.7'})).status,200);
 });
});
