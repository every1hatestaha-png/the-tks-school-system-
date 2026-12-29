// Phase 7: whole-school promotion, notices to everyone, stored closing balances, and lists that open in pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as id} from 'node:crypto';
import {start,emptyDatabase,migrate,today,month} from './harness.mjs';
const add=(m,n)=>new Date(Date.UTC(+m.slice(0,4),+m.slice(5)-1+n,1)).toISOString().slice(0,7);
// Extra classes and students, filled directly. Every seventh student keeps a concession of zero.
const grow=(db,ins,{classes=10,per=30}={})=>{db.exec('BEGIN');for(let g=0;g<classes;g++)ins('classes','g'+g,'S1','Grade '+(g%5+3),'S'+Math.floor(g/5),'R'+g,60,0);for(let i=0;i<classes*per;i++)ins('students','z'+i,'S1','g'+i%classes,'Z'+i,'Pupil '+i,'Parent '+i,String(Math.floor(i/classes)),'active',0,'2026-01-01');db.exec('COMMIT')};
const plan=(classes,exceptions=[])=>({kind:'rollover',to_session:'2027–28',plan:{classes,exceptions}});
const up=(from,to)=>({class_id:from,outcome:'promote',to_class_id:to});

test('a rollover is planned by class with named exceptions',async t=>{
 const {db,call,ins}=await start();ins('classes','c3','S1','Grade 3','A','R3',500,5000*0);
 const go=(b,step='validate',who='admin1')=>call(who,'POST','/api/admin/batches/'+step,b),rules=[up('c1','c2'),up('c2','c3')],odd=[{student_id:'s0',outcome:'retain'},{student_id:'s1',outcome:'graduate'}];
 await t.test('unclear plans are refused in plain words',async()=>{
  const r=(await go(plan([up('c1','c2')]))).data;assert.equal(r.valid,false);assert.match(r.issues[0],/Choose what happens to Grade 2 A/);
  assert.match((await go(plan([up('c1','c2'),up('c2','c1')]))).data.errors[0].message,/higher recognized grade/);
  for(const bad of [{classes:'x'},{classes:[up('c1','x1')]},{classes:[...rules,rules[0]]},{classes:rules,exceptions:[{student_id:'xs',outcome:'retain'}]},{classes:rules,exceptions:[odd[0],odd[0]]}])assert.equal((await go({...plan([]),plan:bad})).status,400,JSON.stringify(bad));
  assert.equal((await go(plan(rules),'validate','accountant')).status,403);
 });
 await t.test('rolls are kept when free and renumbered when taken',async()=>{
  // s0 stays in Grade 1 with roll 0. An old inactive student holds roll 2 in Grade 2, so s2 needs a new number.
  ins('students','old','S1','c2','OLD','Left','G','2','inactive',0,'2026-01-01');
  const v=(await go(plan(rules,odd))).data;assert.equal(v.valid,true,JSON.stringify(v));assert.deepEqual(v.summary,{promote:10,retain:1,graduate:1,'given a new roll number':1});
  assert.equal((await go({...plan(rules,odd),token:'0'.repeat(64)},'commit')).status,409);
  const before=db.prepare('SELECT COUNT(*) n FROM challans').get().n,c=await go({...plan(rules,odd),token:v.token},'commit');assert.equal(c.status,201,JSON.stringify(c.data));assert.equal(c.data.count,12);
  const s=x=>({...db.prepare('SELECT class_id,roll,status FROM students WHERE id=?').get(x)});
  assert.deepEqual(s('s0'),{class_id:'c1',roll:'0',status:'active'});assert.deepEqual(s('s1'),{class_id:'c2',roll:'1',status:'inactive'});assert.deepEqual(s('s4'),{class_id:'c2',roll:'4',status:'active'});assert.deepEqual(s('s2'),{class_id:'c2',roll:'11',status:'active'});assert.deepEqual(s('s3'),{class_id:'c3',roll:'3',status:'active'});
  assert.equal(db.prepare("SELECT session FROM schools WHERE id='S1'").get().session,'2027–28');assert.equal(db.prepare('SELECT COUNT(*) n FROM challans').get().n,before);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM audit_changes WHERE audit_id IS NULL').get().n,0);assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  const d=(await call('admin1','GET','/api/admin/batches/'+c.data.id+'/items')).data;assert.equal(d.items.length,12);assert.equal(d.groups.reduce((n,g)=>n+g.n,0),12);
 });
 await t.test('it cannot run twice on one day',async()=>{assert.equal((await go({...plan([up('c1','c2'),up('c2','c3'),{class_id:'c3',outcome:'graduate'}]),to_session:'2028–29'})).data.valid,false)});
});

test('the database checks the whole plan by itself',async()=>{
 const {db,ins,call}=await start();ins('classes','c3','S1','Grade 3','A','R3',500,0);
 const attempt=(change,items)=>{db.exec('BEGIN');try{change?.();ins('admin_batch_runs','r','S1','rollover','2026–27','2027–28',today,items.length,'admin1',today);for(const i of items)ins('admin_batch_items','S1','r',...i);ins('admin_batch_seals','S1','r');return 'sealed'}catch(e){return e.message}finally{db.exec('ROLLBACK')}};
 const all=[...Array(12)].map((_,i)=>['s'+i,'promote',i%2?'c2':'c1',String(i),i%2?'c3':'c2',String(i)]);
 assert.equal(attempt(null,all),'sealed');assert.match(attempt(null,all.slice(1)),/stale/,'a student is missing');
 assert.match(attempt(()=>db.exec("UPDATE students SET roll='99' WHERE id='s3'"),all),/stale/);assert.match(attempt(()=>db.exec("UPDATE classes SET capacity=5 WHERE id='c3'"),all),/stale/);
 assert.match(attempt(()=>ins('attendance','S1','s0',today,'Present','Manual','admin1',today),all),/stale/);assert.match(attempt(()=>db.exec("UPDATE schools SET session='2030–31' WHERE id='S1'"),all),/stale/);
 await call('teacher','POST','/api/attendance',{date:today,entries:[{student_id:'s0',status:'Present'}]});
 const v=(await call('admin1','POST','/api/admin/batches/validate',plan([up('c1','c2'),up('c2','c3')]))).data;assert.equal(v.valid,false);assert.match(v.issues[0],/1 student already has attendance/);
});

test('a school above the old limits',async t=>{
 const {db,call,ins}=await start();grow(db,ins,{classes:40,per:30});db.exec("UPDATE classes SET capacity=600 WHERE school_id='S1'");
 await t.test('long lists ask for a class or open in pages',async()=>{
  for(const p of ['/api/students','/api/attendance?date='+today])assert.equal((await call('admin1','GET',p)).status,413,p);
  assert.equal((await call('admin1','GET','/api/attendance?class_id=g1')).data.length,30);assert.equal((await call('parent','GET','/api/attendance')).data.length,1);
  const found=(await call('accountant','GET','/api/students?view=directory&paged=1&q=z41')).data;assert.ok(found.total>1);assert.equal(found.rows[0].admission_no,'Z41','the exact admission number comes first');
  const sum=(await call('admin1','GET','/api/attendance?summary=1&date='+today)).data;assert.equal(sum.length,42);assert.equal(sum.reduce((n,r)=>n+r.students,0),1212);assert.equal((await call('teacher','GET','/api/attendance?summary=1')).data.length,1);assert.equal((await call('parent','GET','/api/attendance?summary=1')).status,403);
 });
 await t.test('accounts open in pages and can be searched',async()=>{
  const hash=db.prepare("SELECT password_hash h FROM users WHERE id='parent'").get().h;db.exec('BEGIN');for(let i=0;i<250;i++)ins('users','m'+i,'S1','mother'+i+'@demo.invalid','Mother '+i,'parent',hash,'z'+i,1);db.exec('COMMIT');
  const a=(await call('admin1','GET','/api/admin/accounts')).data;assert.equal(a.total,255);assert.equal(a.accounts.length,100);const c=(await call('admin1','GET','/api/admin/accounts?offset=200')).data;assert.equal(c.accounts.length,55);
  assert.deepEqual((await call('admin1','GET','/api/admin/accounts?q=mother24&role=parent')).data.total,11);assert.equal((await call('admin1','GET','/api/admin/accounts?q=Z17')).data.accounts[0].student_name.startsWith('Pupil 17'),true);
  assert.equal((await call('admin1','GET','/api/admin/accounts?offset=x')).status,400);assert.equal((await call('admin1','GET','/api/admin/accounts?q=foreign')).data.total,0);
 });
 await t.test('one notice reaches more than 2,000 accounts',async()=>{
  const hash=db.prepare("SELECT password_hash h FROM users WHERE id='parent'").get().h;db.exec('BEGIN');for(let i=0;i<2100;i++){ins('users','n'+i,'S1','n'+i+'@demo.invalid','N '+i,'student',hash,'z'+i%1200,1)}db.exec('COMMIT');
  const m=await call('teacher','GET','/api/me');assert.equal(m.status,200);const r=await call('admin1','POST','/api/comms/messages',{request_id:id(),kind:'notice',audience:'families',title:'School closed',body:'The school is closed on Friday.',ack_required:false});assert.equal(r.status,201,JSON.stringify(r.data));
  const d=await call('admin2','POST','/api/comms/messages/'+r.data.id+'/decision',{decision:'published',reason:'Checked'});assert.equal(d.status,201,JSON.stringify(d.data));
  const n=db.prepare('SELECT COUNT(*) n FROM comm_recipients').get().n;assert.ok(n>2000,String(n));assert.equal(db.prepare('SELECT recipient_count n FROM comm_dispatch_seals').get().n,n);
 });
 await t.test('everyone moves in one step',async()=>{
  // Grades 3 to 6 move up within their section, Grade 7 leaves, Grade 1 and 2 stay.
  const rules=[{class_id:'c1',outcome:'retain'},{class_id:'c2',outcome:'retain'},...[...Array(40)].map((_,g)=>g%5===4?{class_id:'g'+g,outcome:'graduate'}:up('g'+g,'g'+(g+1)))];
  const v=(await call('admin1','POST','/api/admin/batches/validate',plan(rules))).data;assert.equal(v.valid,true,JSON.stringify(v).slice(0,300));assert.equal(v.count,1212);
  const r=await call('admin1','POST','/api/admin/batches/commit',{...plan(rules),token:v.token});assert.equal(r.status,201,JSON.stringify(r.data));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM students WHERE school_id='S1' AND status='inactive'").get().n,240);assert.equal(db.prepare("SELECT COUNT(*) n FROM students WHERE class_id='g1' AND status='active'").get().n,30);assert.equal(db.prepare("SELECT COUNT(*) n FROM students WHERE roll LIKE '~bulk%'").get().n,0);
 });
});

test('closing a month stores its balances and reports stay the same',async t=>{
 const {db,call,ins}=await start(),a=add(month,-3),b=add(month,-2),c=add(month,-1),report=async m=>{const d=(await call('accountant','GET','/api/finance/report?month='+m)).data;delete d.closure;delete d.closed;return d},manage=async()=>(await call('admin1','GET','/api/management?tab=finance&month='+month)).data;
 const cols=db.prepare('SELECT name FROM pragma_table_info(?)').all('payments').map(x=>x.name);
 for(const [k,m] of [a,b,c].entries())for(let i=0;i<6;i++){ins('challans','h'+k+i,'S1','s'+i,i%2?'c2':'c1','CH-'+k+i,m,m+'-10',5000,i===1?500:0,m+'-01T05:00:00.000Z');if(i<5){const row={id:'p'+k+i,school_id:'S1',challan_id:'h'+k+i,amount:3000+i,paid_on:m+'-15',method:i%2?'Cash':'Cheque',reference:'',receipt_no:'R'+k+i,collected_by:'accountant',created_at:m+'-15T05:00:00.000Z'};ins('payments',...cols.map(x=>row[x]))}}
 const months=[a,b,c,month],before=[];for(const m of months)before.push(await report(m));const view=await manage();assert.ok(before.at(-1).summary.reconciled);
 const close=async m=>{const r=await call('accountant','POST','/api/finance/approvals',{request_id:id(),kind:'period_close',payload:{month:m,reason:'Reviewed month',confirm:true}});assert.equal(r.status,201,JSON.stringify(r.data));assert.equal((await call('admin1','POST','/api/finance/approvals/'+r.data.id+'/decision',{decision:'approved',reason:'Reviewed'})).data.error,undefined)};
 const strip=v=>JSON.stringify(v,(k,x)=>k==='alerts'||k==='entries'?undefined:x);
 await t.test('every report is identical after each closing',async()=>{for(const m of [a,b,c]){await close(m);for(const [i,x] of months.entries())assert.deepEqual(await report(x),before[i],m+' then '+x)}assert.equal(db.prepare('SELECT COUNT(*) n FROM finance_period_snapshots').get().n,3);assert.equal(strip((await manage()).metrics),strip(view.metrics));assert.equal(strip((await manage()).sections),strip(view.sections))});
 await t.test('stored balances cannot be edited, and the nightly check would notice',async()=>{
  assert.throws(()=>db.exec('DELETE FROM finance_period_snapshots'),/immutable/);const {mod}=await start({only:['admin1']}),ad={one:async(q,p=[])=>db.prepare(q).get(...p)??null,all:async(q,p=[])=>db.prepare(q).all(...p)};assert.deepEqual((await mod.cutoverEvidence(ad,'S1')).issues,[]);
  db.exec('DROP TRIGGER finance_period_snapshots_no_update');db.exec("UPDATE finance_period_snapshots SET accounts=json_set(accounts,'$.cash',1)");assert.match((await mod.cutoverEvidence(ad,'S1')).issues.join(),/closing balances disagree/);
 });
 await t.test('the quick overpayment check matches the full rule',async()=>{
  const {db,call,ins,mod}=await start();await call('accountant','POST','/api/challans/generate',{month,due_date:month+'-28'});const cs=db.prepare('SELECT id,student_id FROM challans ORDER BY student_id').all(),pay=(i,amount,day)=>ins('payments',...cols.map(x=>({id:'v'+i+day,school_id:'S1',challan_id:cs[i].id,receipt_no:'V'+i+day,amount,paid_on:day,method:'Cash',reference:'',collected_by:'accountant',created_at:day})[x]));
  for(const x of db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name='payments'").all())db.exec('DROP TRIGGER '+x.name);pay(0,5000,month+'-02');pay(1,6000,month+'-02');pay(2,3000,month+'-02');pay(2,2500,month+'-03');pay(3,4999,month+'-04');
  for(const to of [month+'-02',month+'-31'])for(const after of ['',add(month,-1)+'-31']){const quick=db.prepare('WITH '+mod.overpaidSql+' SELECT n FROM overpaid').get('S1',after,to).n,full=db.prepare('SELECT COUNT(DISTINCT challan_id) n FROM finance_receipt_balance_violations WHERE school_id=? AND paid_on<=?').get('S1',to).n;assert.equal(quick,full,to);assert.equal(full,to.endsWith('02')?1:2)}
 });
 await t.test('nothing can be posted into a closed month',async()=>{assert.notEqual((await call('accountant','POST','/api/challans/h05/payments',{amount:10,paid_on:c+'-20',method:'Cash',request_id:id()})).status,201)});
});

test('upgrading stores balances for months that are already closed and keeps sent notices',()=>{
 const db=emptyDatabase(5),ins=(x,...v)=>db.prepare('INSERT INTO '+x+' VALUES('+v.map(()=>'?').join(',')+')').run(...v);
 ins('schools','S1','A','M','2026–27',1);ins('users','a','S1','a@demo.invalid','A','admin','x',null,1);ins('users','b','S1','b@demo.invalid','B','teacher','x',null,1);ins('classes','c1','S1','G','A','R',30,5000);ins('students','s0','S1','c1','A1','One','G','1','active',0,'2026-01-01');
 ins('challans','o','S1','s0','c1','CH','2026-02','2026-02-10',5000,0,'2026-02-01T05:00:00.000Z');ins('finance_period_closures',...db.prepare('SELECT name FROM pragma_table_info(?)').all('finance_period_closures').map(c=>({id:'x',school_id:'S1',closed_through:'2026-02',reason:'Done'})[c.name]??(c.name.endsWith('_at')?'2026-03-01':'a')));
 ins('comm_messages','m','S1','k','notice','staff',null,null,null,null,null,'Hello all','Welcome back',0,'a','2026-02-01');ins('comm_decisions','S1','m','published','Checked','a','2026-02-02');
 migrate(db,6);const s=db.prepare('SELECT * FROM finance_period_snapshots').get();assert.deepEqual(JSON.parse(s.accounts),{'fee-income':-5000,receivable:5000});assert.equal(s.events,1);
 assert.equal(db.prepare('SELECT recipient_count n FROM comm_dispatch_seals').get().n,2);assert.throws(()=>db.exec('DELETE FROM comm_dispatch_seals'),/immutable/);assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});
