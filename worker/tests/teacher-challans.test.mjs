// A teacher sees who has paid in their own classes, and can change nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as id} from 'node:crypto';
import {start,today,month} from './harness.mjs';
test('teachers read the challans of their own classes only',async()=>{
 const {db,call}=await start();
 assert.equal((await call('accountant','POST','/api/challans/generate',{month,due_date:month+'-28'})).status,201);
 const all=(await call('accountant','GET','/api/challans?month='+month)).data,own=all.find(x=>x.class_id==='c1'),other=all.find(x=>x.class_id==='c2');
 const payment={amount:own.balance,paid_on:today,method:'Cash',reference:'',request_id:id()};
 assert.equal((await call('teacher','POST','/api/challans/'+own.id+'/payments',payment)).status,403);
 assert.equal((await call('accountant','POST','/api/challans/'+own.id+'/payments',payment)).status,201);

 for(const url of ['/api/challans?month='+month,'/api/challans?month='+month+'&paged=1','/api/challans?paged=1']){
  const r=await call('teacher','GET',url);assert.equal(r.status,200,url);
  const rows=r.data.rows||r.data;assert.equal(rows.length,6,url);assert.ok(rows.every(x=>x.class_id==='c1'),url);
  assert.equal(rows.find(x=>x.id===own.id).status,'Paid');assert.equal(rows.filter(x=>x.status!=='Paid').length,5);
  if(r.data.rows){assert.equal(r.data.total,6);assert.equal(r.data.billed,30000);assert.deepEqual(r.data.class_breakdown.map(x=>x.class_id),['c1'])}
 }
 // Asking for another class or student by name returns nothing.
 for(const q of ['class_id=c2','student_id='+other.student_id])for(const paged of ['','&paged=1']){const r=await call('teacher','GET','/api/challans?month='+month+'&'+q+paged);assert.equal((r.data.rows||r.data).length,0,q+paged)}
 const lines=await call('teacher','GET','/api/challans/lines?ids='+own.id+','+other.id);assert.equal(lines.status,200);assert.deepEqual([...new Set(lines.data.map(x=>x.challan_id))],[own.id]);

 // Money, receipts and school-wide totals stay with the office.
 for(const url of ['/api/challans/'+own.id+'/payments','/api/fees/arrears?through='+month,'/api/fees/collections?month='+month,'/api/fees/plans','/api/challans/preview?month='+month])assert.equal((await call('teacher','GET',url)).status,403,url);
 assert.equal((await call('teacher','POST','/api/challans/generate',{month,due_date:month+'-28'})).status,403);

 // Removing the class removes the challans at once.
 db.exec("DELETE FROM teacher_classes WHERE user_id='teacher'");
 assert.deepEqual((await call('teacher','GET','/api/challans?month='+month)).data,[]);
});
