import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
test('private preview: role isolation, persistent updates, and linked records',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'tks-preview-'));
 const file=join(dir,'index.mjs');
 const sql=new DatabaseSync(':memory:');
 sql.exec(await readFile(new URL('../db/schema.sql',import.meta.url),'utf8'));
 const DB={prepare(query){return {bind(...params){const st=sql.prepare(query);return {all:async()=>({results:st.all(...params)}),first:async()=>st.get(...params)??null,run:async()=>({meta:{changes:Number(st.run(...params).changes)}})}}}},async batch(stmts){sql.exec('BEGIN');try{const r=[];for(const s of stmts)r.push(await s.run());sql.exec('COMMIT');return r}catch(e){sql.exec('ROLLBACK');throw e}}};
 try{
 execFileSync(process.execPath,['preview/build.mjs',file]);const {default:worker}=await import(pathToFileURL(file));
 let cookies={};
 const request=async(path,role,method='GET',body,expected=200)=>{const r=await worker.fetch(new Request('https://preview.invalid'+path,{method,headers:{...(cookies[role]?{cookie:cookies[role]}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined}),{DB});const data=await r.json();assert.equal(r.status,expected,JSON.stringify(data));if(r.headers.has('set-cookie'))cookies[role]=r.headers.get('set-cookie').split(';')[0];return data};
 assert.equal((await worker.fetch(new Request('https://preview.invalid/'),{DB})).status,200);
 const app=await (await worker.fetch(new Request('https://preview.invalid/app.js'),{DB})).text();assert.match(app,/Choose a test workspace/);
 await request('/api/me','anonymous','GET',null,401);
 for(const role of ['admin','accountant','teacher','student','parent']){
 await request('/api/login',role,'POST',{preview_role:role});assert.equal((await request('/api/me',role)).user.role,role);await request('/api/dashboard',role);
 }
 const students=await request('/api/students','admin');assert.equal(students.length,51);
 assert.equal((await request('/api/classes','admin')).length,17);
 assert.equal((await request('/api/students','teacher')).length,3);
 assert.equal((await request('/api/students','parent')).length,1);
 await request('/api/audit','student','GET',null,403);
 const c=students[0];await request('/api/attendance','admin','POST',{date:'2026-12-23',entries:[{student_id:c.id,status:'Late'}]});
 const list=await request('/api/attendance?date=2026-12-23','admin');assert.equal(list.find(x=>x.id===c.id).status,'Late');
 const challans=await request('/api/challans?month=2026-12','accountant');const ch=challans.find(x=>x.balance>0);assert.ok(ch);
 await request('/api/challans/'+ch.id+'/payments','accountant','POST',{amount:ch.balance,paid_on:'2026-12-23',method:'Cash',reference:'Demo receipt'},201);
 const detail=await request('/api/challans/'+ch.id+'/payments','admin');assert.equal(detail.challan.balance,0);
 assert.equal((await request('/api/challans?month=2026-12','parent')).length,1);
 await request('/api/challans/'+ch.id+'/payments','student','POST',{amount:1,paid_on:'2026-12-23',method:'Cash'},403);
 const parentStudent=(await request('/api/students','parent'))[0],section=(await request('/api/classes','admin')).find(x=>x.id===parentStudent.class_id),before=(await request('/api/challans?month=2026-12','parent'))[0];
 const edit={name:'Synthetic revised student',guardian:'Synthetic revised guardian',roll:parentStudent.roll,concession:400};
 await request('/api/students/'+parentStudent.id,'accountant','PATCH',edit,403);
 await request('/api/students/'+parentStudent.id,'admin','PATCH',edit);
 await request('/api/classes/'+section.id,'admin','PATCH',{room:section.room,capacity:1,monthly_fee:9900},409);
 await request('/api/classes/'+section.id,'admin','PATCH',{room:'Updated room',capacity:section.capacity,monthly_fee:9900});
 const generated=await request('/api/challans/generate','accountant','POST',{month:'2027-01',due_date:'2027-01-10'},201);assert.equal(generated.created,51);
 const repeated=await request('/api/challans/generate','accountant','POST',{month:'2027-01',due_date:'2027-01-10'},201);assert.equal(repeated.created,0);
 const next=(await request('/api/challans?month=2027-01','parent'))[0];assert.equal(next.gross,9900);assert.equal(next.concession,400);
 assert.equal((await request('/api/challans?month=2026-12','parent'))[0].total,before.total);
 const ar=await request('/api/fees/arrears?through=2026-12','accountant');assert.ok(ar.length&&ar.every(c=>c.month<='2026-12'&&c.balance>0));
 await request('/api/challans/'+next.id+'/payments','accountant','POST',{amount:50,paid_on:'2027-02-01',method:'Cash'},201);
 const paid=await request('/api/fees/collections?month=2027-02','accountant');assert.ok(paid.some(r=>r.challan_id===next.id&&r.month==='2027-01'&&r.amount===50));
 await request('/api/fees/collections?month=2027-02','parent','GET',null,403);
 await request('/api/fees/arrears?through=2027-01','teacher','GET',null,403);
 assert.ok((await request('/api/audit','admin')).some(a=>a.event==='student.profile_updated'));
 const exams=await request('/api/exams','parent');assert.equal(exams.length,1);const result=await request('/api/exams/'+exams[0].id,'parent');assert.equal(result.students.length,1);
 await request('/api/logout','admin','POST',{});await request('/api/me','admin','GET',null,401);await request('/api/login','admin','POST',{preview_role:'admin'});assert.equal((await request('/api/challans/'+ch.id+'/payments','admin')).challan.balance,0);
 }finally{sql.close();await rm(dir,{recursive:true,force:true})}
});
