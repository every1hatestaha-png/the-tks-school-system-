// Phase 5: reviewed results, corrections that keep the original mark, grades, and locked attendance.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as id} from 'node:crypto';
import {start,emptyDatabase,migrate,today} from './harness.mjs';
const back=n=>new Date(Date.parse(today)-n*86400000).toISOString().slice(0,10);
const tools=call=>({
 exam:async(who='teacher',b={})=>{const r=await call(who,'POST','/api/exams',{name:'Mid term',term:'Term 1',class_id:'c1',date:today,subjects:[{name:'English',total:50},{name:'Maths',total:100}],...b});assert.equal(r.status,201,JSON.stringify(r.data));return r.data.id},
 get:async(id,who='teacher')=>(await call(who,'GET','/api/exams/'+id)).data,
 fill:async(id,who='teacher',f=s=>s.total)=>{const d=(await call(who,'GET','/api/exams/'+id)).data;return call(who,'POST','/api/exams/'+id+'/marks',{entries:d.students.flatMap(s=>d.subjects.map(q=>({student_id:s.id,subject_id:q.id,obtained:f(q,s)})))})},
 submit:(id,who='teacher')=>call(who,'POST','/api/exams/'+id+'/submit',{note:'Checked twice'}),
 decide:(id,decision='approved',who='admin1')=>call(who,'POST','/api/reviews/'+id+'/decision',{decision,reason:'Reviewed'}),
 list:async(who='admin1')=>(await call(who,'GET','/api/reviews')).data,
});
// Grades come from the school policy, which itself needs two administrators.
const bands=async(call,grading_bands,base=0)=>{
 const setup=(await call('admin2','GET','/api/institution/setup')).data,policy={term_start:'2026-04-01',term_end:'2027-03-31',working_days:[1,2,3,4,5],closures:[],fee_due_day:10,grading_bands,references:setup.policy.references};
 const v=await call('admin2','POST','/api/institution/setup/revisions',{request_id:id(),base_revision:base,submit:true,reason:'Synthetic scale',policy});assert.equal(v.status,201,JSON.stringify(v.data));
 assert.equal((await call('admin1','POST','/api/institution/setup/revisions/'+v.data.version.id+'/decision',{decision:'approved',reason:'Reviewed'})).status,201);
};

test('results are reviewed before families see them',async t=>{
 const {db,call}=await start(),{exam,get,fill,submit,decide,list}=tools(call);let e,r;
 await bands(call,[{label:'A',min_percent:80},{label:'B',min_percent:60},{label:'F',min_percent:0}]);
 await t.test('a result cannot be sent with missing marks',async()=>{e=await exam();assert.equal((await submit(e)).status,409);assert.equal((await fill(e,'teacher',(q,s)=>s.id==='s0'?(q.total===50?39:80):q.total/2)).status,200)});
 await t.test('sending it does not publish it, and locks the marks',async()=>{
  r=(await submit(e)).data;assert.equal(r.pending_approval,true);assert.equal((await submit(e)).status,409);
  assert.deepEqual((await call('parent','GET','/api/exams')).data,[]);assert.equal((await fill(e)).status,409);
  assert.throws(()=>db.exec('UPDATE marks SET obtained=1'),/waiting for review/);assert.throws(()=>db.exec("UPDATE exam_subjects SET total=200"),/waiting for review/);assert.throws(()=>db.exec("UPDATE exams SET name='x'"),/waiting for review/);
 });
 await t.test('only a different administrator can approve',async()=>{
  for(const who of ['teacher','accountant','parent'])assert.equal((await decide(r.id,'approved',who)).status,403,who);assert.equal((await decide(r.id,'approved','foreign')).status,404);
  assert.throws(()=>db.prepare('INSERT INTO academic_decisions VALUES(?,?,?,?,?,?,?)').run(r.id,'S1','approved','Self approved',null,'teacher',today),/second person/);
  assert.throws(()=>db.exec('UPDATE exams SET published=1'),/waiting for review/);
 });
 await t.test('a returned result can be fixed and sent again',async()=>{
  assert.equal((await decide(r.id,'rejected')).status,201);const d=await get(e);assert.equal(d.exam.published,0);assert.equal(d.review.status,'rejected');assert.equal(d.review.decision_reason,'Reviewed');
  assert.throws(()=>db.exec('UPDATE exams SET published=1'),/second person/);
  assert.equal((await call('teacher','POST','/api/exams/'+e+'/marks',{entries:[{student_id:'s2',subject_id:d.subjects[0].id,obtained:26}]})).status,200);
  r=(await submit(e)).data;assert.equal((await decide(r.id,'withdrawn','teacher')).status,201);r=(await submit(e)).data;assert.equal((await list()).pending.length,1);assert.equal((await decide(r.id)).status,201);assert.equal((await decide(r.id)).status,409);
 });
 await t.test('families see the approved result with grades and nothing internal',async()=>{
  const d=(await call('parent','GET','/api/exams/'+e)).data;assert.equal(d.exam.published,1);assert.deepEqual(d.students.map(s=>s.id),['s0']);
  assert.deepEqual(d.results,[{student_id:'s0',obtained:119,total:150,percent:79.3,grade:'B',revised_on:null}]);assert.deepEqual(d.marks.map(m=>m.grade).sort(),['A','B']);
  assert.equal('review' in d||'corrections' in d||'review_status' in d.exam,false);
 });
 await t.test('a later grading policy does not change an issued report card',async()=>{
  await bands(call,[{label:'Pass',min_percent:40},{label:'Fail',min_percent:0}],1);assert.equal((await get(e)).results.find(x=>x.student_id==='s0').grade,'B');
  const n=await exam('teacher',{name:'Final'});await fill(n);await decide((await submit(n)).data.id);assert.equal((await get(n)).results[0].grade,'Pass');
 });
 await t.test('an administrator who entered marks cannot approve them',async()=>{
  const n=await exam('teacher',{name:'Quiz'});await fill(n,'admin1');const q=(await submit(n)).data.id;assert.equal((await list()).pending[0].entered_marks,1);
  const no=await decide(q);assert.equal(no.status,409);assert.match(no.data.error,/different administrator/);assert.equal((await decide(q,'approved','admin2')).status,201);
 });
});

test('published marks are corrected without losing the original',async t=>{
 const {db,call}=await start(),{exam,get,fill,submit,decide,list}=tools(call),e=await exam();await fill(e,'teacher',q=>q.total/2);await decide((await submit(e)).data.id);
 const sub=(await get(e)).subjects[0].id,ask=(obtained,b={},who='teacher')=>call(who,'POST','/api/exams/'+e+'/corrections',{student_id:'s0',subject_id:sub,obtained,reason:'Rechecked paper',...b});let c;
 await t.test('bad requests are refused',async()=>{
  for(const v of [-1,51,1.5,'30',null])assert.equal((await ask(v)).status,400,String(v));assert.equal((await ask(25)).status,409);assert.equal((await ask(30,{reason:''})).status,400);
  assert.equal((await ask(30,{student_id:'s1'})).status,404);assert.equal((await ask(30,{},'foreign')).status,404);assert.equal((await ask(30,{},'parent')).status,403);
  const draft=await exam('teacher',{name:'Draft'});assert.equal((await call('teacher','POST','/api/exams/'+draft+'/corrections',{student_id:'s0',subject_id:sub,obtained:30,reason:'Rechecked'})).status,404);
 });
 await t.test('nothing changes until it is approved',async()=>{
  c=(await ask(40)).data;assert.equal((await ask(41)).status,409);assert.equal((await get(e,'parent')).results[0].obtained,75);assert.equal((await decide(c.id,'approved','teacher')).status,403);assert.equal((await decide(c.id)).status,201);
 });
 await t.test('the new mark shows everywhere and the original stays',async()=>{
  const p=await get(e,'parent');assert.equal(p.results[0].obtained,90);assert.equal(p.results[0].revised_on,today);assert.equal(JSON.stringify(p).includes('Rechecked'),false);assert.equal('original' in p.marks[0],false);
  assert.equal((await get(e)).marks.find(m=>m.student_id==='s0'&&m.subject_id===sub).original,25);
  assert.equal(db.prepare("SELECT obtained FROM marks WHERE student_id='s0' AND subject_id=?").get(sub).obtained,25);assert.throws(()=>db.exec('UPDATE marks SET obtained=1'),/published assessment/);
  const m=await call('admin1','GET','/api/management?tab=academics&month='+today.slice(0,7));assert.equal(m.status,200);assert.ok(JSON.stringify(m.data).includes('465'),'management totals use the corrected mark');
 });
 await t.test('a second correction starts from the corrected mark',async()=>{
  const d=(await ask(45)).data;assert.equal((await list()).pending[0].old_value,40);await decide(d.id);assert.equal((await get(e)).results.find(x=>x.student_id==='s0').obtained,95);
  for(const x of ['academic_requests','academic_decisions'])assert.throws(()=>db.exec('DELETE FROM '+x),/immutable/);
 });
 await t.test('teachers see their own requests, other roles and schools see none',async()=>{
  assert.equal((await list('teacher')).recent.length,3);assert.deepEqual((await list('foreign')).recent,[]);for(const who of ['accountant','parent'])assert.equal((await call(who,'GET','/api/reviews')).status,403);
 });
});

test('old attendance needs approval',async t=>{
 const {db,call}=await start(),{decide,list}=tools(call),old=back(4),mark=(date,entries,b={},who='teacher')=>call(who,'POST','/api/attendance',{date,entries,...b}),st=(s,d)=>db.prepare('SELECT status FROM attendance WHERE student_id=? AND day=?').get(s,d)?.status;
 let r;
 await t.test('today and the last three days stay open',async()=>{for(const n of [0,3])assert.deepEqual((await mark(back(n),[{student_id:'s0',status:'Present'}])).data,{count:1});assert.deepEqual((await mark(back(3),[{student_id:'s0',status:'Late'}])).data,{count:1})});
 await t.test('an older date asks for a reason and waits',async()=>{
  assert.equal((await mark(old,[{student_id:'s0',status:'Absent'}])).status,400);r=await mark(old,[{student_id:'s0',status:'Absent'},{student_id:'s2',status:'Present'}],{reason:'Register found'});
  assert.equal(r.status,201);assert.equal(r.data.count,2);assert.equal(st('s0',old),undefined);assert.equal((await mark(old,[{student_id:'s0',status:'Late'}],{reason:'Again please'},'admin1')).status,409);
  assert.equal((await mark(old,[{student_id:'s1',status:'Late'}],{reason:'Other class'})).status,404);assert.equal((await call('admin1','GET','/api/reviews/'+r.data.id)).data.items.length,2);
 });
 await t.test('the database refuses a direct change to a locked date',()=>{
  assert.throws(()=>db.prepare('INSERT INTO attendance VALUES(?,?,?,?,?,?,?)').run('S1','s4',old,'Present','Manual','admin1',today),/locked/);
 });
 await t.test('approval applies every line and keeps the history',async()=>{
  assert.equal((await decide(r.data.id,'approved','teacher')).status,403);assert.equal((await decide(r.data.id)).status,201);assert.equal(st('s0',old),'Absent');assert.equal(st('s2',old),'Present');
  const n=await mark(old,[{student_id:'s0',status:'Leave'}],{reason:'Leave letter came'},'admin1');assert.equal((await decide(n.data.id)).status,403);assert.equal((await decide(n.data.id,'approved','admin2')).status,201);
  const h=(await call('admin1','GET','/api/attendance/history?student_id=s0&date='+old)).data.entries;assert.deepEqual(h.map(x=>[x.prior_status,x.new_status]),[[null,'Absent'],['Absent','Leave']]);
  assert.equal((await mark(old,[{student_id:'s0',status:'Leave'}],{reason:'No real change'})).status,409);
  assert.throws(()=>db.exec("UPDATE attendance SET status='Present' WHERE day='"+old+"'"),/locked/);assert.equal((await list()).pending.length,0);
 });
});

test('upgrading keeps published results and old attendance',()=>{
 const db=emptyDatabase(4),ins=(x,...v)=>db.prepare('INSERT INTO '+x+' VALUES('+v.map(()=>'?').join(',')+')').run(...v);
 ins('schools','S1','A','M','2026–27',1);ins('classes','c1','S1','G','A','R',30,5000);ins('students','s0','S1','c1','A1','One','G','1','active',0,'2026-01-01');ins('users','a','S1','a@demo.invalid','A','admin','x',null,1);
 ins('exams','e','S1','c1','Old','T1','2026-02-01',0);ins('exam_subjects','q','S1','e','English',50);ins('marks','S1','q','s0',30);db.exec('UPDATE exams SET published=1');ins('attendance','S1','s0','2026-02-02','Present','Manual','a','2026-02-02');
 migrate(db,5);assert.equal(db.prepare('SELECT published FROM exams').get().published,1);assert.deepEqual({...db.prepare('SELECT obtained,original FROM marks_current').get()},{obtained:30,original:30});assert.equal(db.prepare('SELECT status FROM attendance').get().status,'Present');
});
