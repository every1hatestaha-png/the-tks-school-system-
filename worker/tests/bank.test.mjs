// Bank statement import: reading the bank's file, saving it, finding matches, and locking the month.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID as id} from 'node:crypto';
import vm from 'node:vm';
import {start,emptyDatabase,migrate,month} from './harness.mjs';
const box={TextDecoder,Uint8Array,Date,Math,Number,Object,Array,String,Error};box.globalThis=box;vm.runInNewContext(readFileSync(new URL('../public/bank.js',import.meta.url),'utf8'),box);
const bank=box.tksBankReader,plain=x=>JSON.parse(JSON.stringify(x)),open=(text,m,typed)=>{const rows=bank.parse(text),setup=bank.detect(rows);return plain(bank.read(rows,setup,m,typed))};
const add=(m,n)=>new Date(Date.UTC(+m.slice(0,4),+m.slice(5)-1+n,1)).toISOString().slice(0,7);

test('bank files are read as banks write them',async t=>{
 await t.test('account details above the table, quoted amounts and a running balance',()=>{
  const r=open('Account Title:,SYNTHETIC SCHOOL\nAccount No,000\n\nDate,Particulars,Instrument No,Debit,Credit,Balance\n01/11/2026,Opening Balance,,,,"10,000.00"\n02/11/2026,"IBFT FROM ALI, KHAN",TRX90001,,"5,000.00","15,000.00"\n13-Nov-2026,Cheque paid,778812,"1,200.00",,"13,800.00"\nTotal,,,"1,200.00","5,000.00",\n','2026-11');
  assert.deepEqual(r.problems,[]);assert.equal(r.opening,10000);assert.equal(r.closing,13800);
  assert.deepEqual(r.lines,[{entry_on:'2026-11-02',amount:5000,reference:'IBFT FROM ALI, KHAN · TRX90001'},{entry_on:'2026-11-13',amount:-1200,reference:'Cheque paid · 778812'}]);
 });
 await t.test('newest first, other months, and semicolons',()=>{
  const r=open('Date;Description;Withdrawal;Deposit;Balance\n2026-12-01;Later;;10;1110\n2026-11-20;B;100;;1100\n2026-11-05;A;;200;1200\n2026-10-31;Before;;500;1000\n','2026-11');
  assert.deepEqual(r.problems,[]);assert.deepEqual(r.lines.map(l=>l.amount),[200,-100]);assert.equal(r.opening,1000);assert.equal(r.closing,1100);assert.match(r.notes.join(' '),/other months left out: 2\./);
 });
 await t.test('one signed amount needs typed balances that agree',()=>{
  const f='Date,Narration,Amount\n11/25/2026,Fee,3000\n11/26/2026,Charge,(250)\n';
  assert.match(open(f,'2026-11').problems[0],/opening balance/i);assert.match(open(f,'2026-11',{opening:'1000',closing:'4000'}).problems[0],/gives 3750\.00, not 4000\.00/);
  const r=open(f,'2026-11',{opening:'1,000',closing:'3,750'});assert.deepEqual(r.problems,[]);assert.deepEqual(r.lines.map(l=>[l.entry_on,l.amount]),[['2026-11-25',3000],['2026-11-26',-250]]);
 });
 await t.test('paisa are rounded without changing whole-rupee deposits or the closing balance',()=>{
  const r=open('Date,Details,Debit,Credit,Balance\n01/11/2026,Charge,23.45,,976.55\n02/11/2026,Fee,,5000,5976.55\n03/11/2026,Tax,0.30,,5976.25\n04/11/2026,Tax,0.40,,5975.85\n','2026-11');
  assert.deepEqual(r.problems,[]);assert.deepEqual(r.lines.map(l=>l.amount),[-23,5000,-1]);assert.equal(r.opening+r.lines.reduce((n,l)=>n+l.amount,0),r.closing);assert.equal(r.closing,5976);assert.match(r.lines[0].reference,/bank: -23\.45/);assert.match(r.notes.join(' '),/with paisa: 3\./);
 });
 await t.test('a damaged or wrong file is refused in plain words',()=>{
  assert.match(open('Date,Details,Debit,Credit,Balance\n01/11/2026,A,,100,1100\n02/11/2026,B,,100,1300\n','2026-11').problems[0],/Row 3: the balance does not follow/);
  assert.match(open('Date,Details,Debit,Credit,Balance\n01/11/2026,A,,1OO,1100\n','2026-11').problems[0],/not a number/);
  assert.match(open('Date,Details,Debit,Credit,Balance\n31/02/2026,A,,100,1100\n','2026-02').problems[0],/not a date/);
  assert.match(open('Date,Details,Debit,Credit,Balance\n01/10/2026,A,,100,1100\n','2026-11').problems[0],/no transactions in 2026-11/);
  assert.throws(()=>bank.parse('hello'),/No table/);
  for(const [head,why] of [[[0x50,0x4b,3,4],/Excel/],[[0xd0,0xcf,0x11],/Excel/],[[0x25,0x50,0x44,0x46],/PDF/]])assert.throws(()=>bank.decode(new Uint8Array(head).buffer),why);
  assert.equal(bank.decode(new Uint8Array([0xff,0xfe,0x41,0]).buffer),'A');
 });
 await t.test('amounts and dates in common forms',()=>{
  for(const [v,p] of [['1,234.50',123450],['(10)',-1000],['50 DR',-5000],['50.00 Cr',5000],['PKR 7',700],['7-',-700],['',null],['-',null]])assert.equal(bank.amount(v),p,v);
  assert.ok(Number.isNaN(bank.amount('12a')));for(const [v,o,d] of [['3/4/26','dmy','2026-04-03'],['3/4/26','mdy','2026-03-04'],['05 Nov 2026','dmy','2026-11-05'],['Nov 5, 2026','dmy','2026-11-05'],['2026-11-05 10:22','dmy','2026-11-05'],['5/13/2026','dmy',null]])assert.equal(bank.date(v,o),d,v);
 });
});

// Three bank receipts last month: two for the same amount, one with a transaction number.
async function school(){
 const kit=await start(),{db,call,ins}=kit,m=add(month,-1);
 const cols=db.prepare("SELECT name FROM pragma_table_info('payments')").all().map(c=>c.name);
 for(const [i,amount,day,ref] of [[0,3000,'05','TRX-550011'],[2,4000,'06',''],[4,4000,'07',''],[6,2500,'10','']]){
  ins('challans','h'+i,'S1','s'+i,'c1','N'+i,m,m+'-10',5000,0,m+'-01T00:00:00.000Z');
  const v={id:'r'+i,school_id:'S1',challan_id:'h'+i,receipt_no:'R'+i,amount,paid_on:m+'-'+day,method:'Bank transfer',reference:ref,collected_by:'accountant',created_at:m+'-'+day+'T00:00:00.000Z',request_id:id(),request_key:id()};ins('payments',...cols.map(c=>v[c]??null));
 }
 const L=(day,amount,reference)=>({entry_on:m+'-'+day,amount,reference}),lines=[L('05',3000,'IBFT 550011 ALI'),L('06',4000,'CASH DEP'),L('08',4000,'CASH DEP'),L('11',2500,'ONLINE'),L('30',-50,'SMS CHARGES')];
 const save=(x={},who='accountant')=>call(who,'POST','/api/finance/bank',{request_id:id(),month:m,opening:0,closing:lines.reduce((n,l)=>n+l.amount,0),reference:'Synthetic bank',lines,...x});
 const view=async(q='')=>(await call('accountant','GET','/api/finance/bank?month='+m+q)).data;
 return {...kit,m,lines,save,view};
}
test('a statement is imported, matched and locked',async t=>{
 const {db,call,m,lines,save,view}=await school();let sid;
 await t.test('saving checks access, months, totals and repeats',async()=>{
  assert.equal((await save({},'teacher')).status,403);assert.equal((await save({closing:1})).status,400);
  assert.match((await save({lines:[{...lines[0],entry_on:add(m,-1)+'-05'}],closing:3000})).data.error,/Line 1: the date is outside/);
  assert.equal((await save({lines:Array(2001).fill(lines[0]),closing:3000*2001})).status,400);
  sid=id();const r=await save({request_id:sid});assert.equal(r.status,201,JSON.stringify(r.data));assert.equal(r.data.lines,5);
  assert.equal((await save({request_id:sid})).data.replayed,true);assert.equal((await save({request_id:sid,reference:'Other bank'})).status,409);assert.match((await save()).data.error,/already has a bank statement/);
  assert.deepEqual((await view()).lines.map(l=>l.reference),lines.map(l=>l.reference),'bank order is kept');
 });
 const pairsOf=r=>r.suggestions.map(p=>({line_id:p.line_id,event_id:p.event_id})),suggest=async(who='accountant')=>(await call(who,'GET','/api/finance/bank/'+sid+'/suggestions')).data;
 const post=(pairs,x={},who='accountant')=>call(who,'POST','/api/finance/bank/'+sid+'/matches',{request_id:id(),pairs,...x});
 await t.test('only clear pairs are proposed',async()=>{
  const r=await suggest();assert.deepEqual(r.suggestions.map(p=>[p.line_reference,p.event_id,p.reason]),[['IBFT 550011 ALI','receipt:r0','reference'],['ONLINE','receipt:r6','date']]);assert.equal(r.remaining,3);
  assert.equal((await call('foreign','GET','/api/finance/bank/'+sid+'/suggestions')).status,404);assert.equal((await call('teacher','GET','/api/finance/bank/'+sid+'/suggestions')).status,403);
 });
 await t.test('one wrong pair stops the whole set',async()=>{
  const good=pairsOf(await suggest()),all=(await view()).lines,dep=all.filter(l=>l.reference==='CASH DEP').map(l=>l.id);
  for(const bad of [[...good,{line_id:dep[0],event_id:'receipt:r0'}],[...good,{line_id:dep[0],event_id:'receipt:none'}],[...good,{line_id:'none',event_id:'receipt:r2'}],[...good,good[0]],[{line_id:dep[0],event_id:'receipt:r2'},{line_id:dep[1],event_id:'receipt:r2'}],[{line_id:dep[0],event_id:'receipt:r2'},{line_id:dep[0],event_id:'receipt:r4'}]])assert.equal((await post(bad)).status,409,JSON.stringify(bad));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM finance_bank_matches').get().n,0);assert.equal((await post([])).status,400);assert.equal((await post(good,{},'foreign')).status,404);
  const key=id();assert.equal((await post(good,{request_id:key})).data.matched,2);assert.equal((await post(good,{request_id:key})).data.replayed,true);assert.equal((await post(good)).status,409);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM finance_bank_match_open').get().n,0);
  const v=await view('&lines=open&book=open');assert.equal(v.line_total,3);assert.deepEqual(v.book.map(e=>e.event_id),['receipt:r2','receipt:r4']);
 });
 await t.test('the database refuses a match written around the check',()=>{
  const line=db.prepare("SELECT l.id FROM finance_bank_lines l WHERE l.reference='SMS CHARGES'").get().id,set=db.prepare('SELECT id FROM finance_bank_match_sets').get().id;
  assert.throws(()=>db.prepare("INSERT INTO finance_bank_matches VALUES('S1',?,'receipt:r2','accountant','x')").run(line),/invalid or duplicate bank match/);
  for(const s of [set,'none'])assert.throws(()=>db.prepare("INSERT INTO finance_bank_match_open VALUES('S1',?)").run(s),/invalid or duplicate bank match/);
  assert.throws(()=>db.exec('DELETE FROM finance_bank_match_sets'),/immutable/);assert.throws(()=>db.exec("UPDATE finance_bank_match_sets SET pairs='[]'"),/immutable/);
 });
 await t.test('the rest is matched by hand, a missing charge is recorded, and another person locks the month',async()=>{
  const all=(await view('&lines=open')).lines;
  const c=(await call('accountant','GET','/api/finance/bank/'+sid+'/suggestions?line_id='+all[1].id)).data;assert.deepEqual(c.candidates.map(e=>e.event_id),['receipt:r4','receipt:r2'],'closest date first');
  assert.equal((await call('accountant','POST','/api/finance/bank/'+all[0].id+'/match',{event_id:'receipt:r2'})).status,201);assert.equal((await call('accountant','POST','/api/finance/bank/'+all[1].id+'/match',{event_id:'receipt:r4'})).status,201);
  const ask=async(kind,payload)=>{const r=await call('accountant','POST','/api/finance/approvals',{request_id:id(),kind,payload});assert.ok(r.status<300,JSON.stringify(r.data));return r.data.id},yes=(rid,who)=>call(who,'POST','/api/finance/approvals/'+rid+'/decision',{decision:'approved',reason:'Reviewed'});
  const early=await ask('bank_finalize',{target_id:sid,reason:'Too early'});assert.equal((await yes(early,'admin1')).status,409);
  const v=await ask('voucher',{posted_on:m+'-30',debit_account:'other-expense',credit_account:'bank',amount:50,description:'SMS charges',reference:''});assert.equal((await yes(v,'admin1')).status,201);
  const last=pairsOf(await suggest());assert.equal(last.length,1);assert.equal((await post(last)).status,201);
  assert.equal((await yes(early,'admin1')).status,201);assert.equal((await view()).statement.status,'finalized');
  assert.equal((await post(last)).status,409);
 });
});
test('a shared part of a receipt number does not hide the right match',async()=>{
 const {mod}=await start({only:['admin1']}),L=(id,reference,amount=4000)=>({id,reference,amount,entry_on:'2026-11-20'}),E=n=>({event_id:'e'+n,document_no:'RC2026-11-'+n,reference:'',description:'',amount:4000,posted_on:'2026-11-0'+n});
 const got=(l,e)=>mod.bankSuggestions(l,e).map(p=>[p.line_id,p.event_id]);
 assert.deepEqual(got([L('a','IBFT RC2026-11-1'),L('b','rc2026-11-2 fee')],[E(1),E(2),E(3)]),[['a','e1'],['b','e2']]);
 assert.deepEqual(got([L('a','RC2026-11-1'),L('b','RC2026-11-1')],[E(1)]),[],'two lines for one entry');assert.deepEqual(got([L('a','RC2026-11-1',4001)],[E(1)]),[],'a different amount');
});
test('a voided draft frees its entries for the corrected statement',async()=>{
 const {db,call,save,view}=await school(),sid=id();await save({request_id:sid});
 const go=async s=>{const r=(await call('accountant','GET','/api/finance/bank/'+s+'/suggestions')).data;return call('accountant','POST','/api/finance/bank/'+s+'/matches',{request_id:id(),pairs:r.suggestions.map(p=>({line_id:p.line_id,event_id:p.event_id}))})};
 assert.equal((await go(sid)).status,201);assert.equal((await call('accountant','POST','/api/finance/bank/'+sid+'/void',{reason:'Wrong file'})).status,403);assert.equal((await call('admin1','POST','/api/finance/bank/'+sid+'/void',{reason:'Wrong file'})).status,201);
 const next=id();assert.equal((await save({request_id:next})).status,201);assert.equal((await go(next)).data.matched,2);assert.equal((await view()).statement.id,next);assert.equal(db.prepare('SELECT COUNT(*) n FROM finance_bank_matches').get().n,4);
});
test('an existing database gains the import without touching old statements',()=>{
 const db=emptyDatabase(6),n=()=>db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger'").get().n,before=n();migrate(db,7,7);assert.equal(n()-before,6);assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
});
