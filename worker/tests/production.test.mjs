// Production mode: real records in their own database, one guarded setup, and nothing that says demo.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from '../build.mjs';
import {emptyDatabase,migrate,start,d1,S} from './harness.mjs';
const CODE='setup-code-for-tests-0123456789',PEPPER='y'.repeat(64);
async function live({mode='production',database=null,env={}}={}){
 const {out}=await build(join(await mkdtemp(join(tmpdir(),'tks-live-')),'worker.mjs')),mod=await import(pathToFileURL(out)),db=database??emptyDatabase();
 if(!database)db.exec("UPDATE deployment_mode SET mode='production' WHERE id=1");
 const e={DB:d1(db),AUTH_PEPPER:PEPPER,SETUP_CODE:CODE,SCHOOL_MODE:mode,...env},jars={};
 const call=async(who,method,path,body,ip='10.0.0.1')=>{const jar=who?(jars[who]??={}):{},headers={'cf-connecting-ip':ip,origin:'https://live.test',...(body===undefined?{}:{'content-type':'application/json'}),...(Object.keys(jar).length?{cookie:Object.entries(jar).map(([k,v])=>k+'='+v).join('; ')}:{})};
  const r=await mod.default.fetch(new Request('https://live.test'+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)}),e),raw=await r.text();for(const c of r.headers.getSetCookie()){const [k,v]=c.split(';')[0].split('=');if(v)jar[k]=v;else delete jar[k]}
  let data;try{data=JSON.parse(raw)}catch{data=raw}return {status:r.status,data}};
 return {db,call,mod,env:e};
}
const form=(x={})=>({code:CODE,name:'Real School',campus:'Main Campus',session:'2026-27',admins:[{name:'Director One',email:'one@school.pk'},{name:'Admin Two',email:'two@school.pk'}],...x});
test('a production school is set up once and then works like any other',async t=>{
 const {db,call,mod,env}=await live();let people;
 await t.test('nothing works before setup, and setup is guarded',async()=>{
  assert.deepEqual((await call(null,'GET','/api/setup')).data,{needed:true});assert.deepEqual((await call(null,'GET','/health')).data,{ok:true,environment:'production',release:(await call(null,'GET','/health')).data.release});
  assert.equal((await call(null,'POST','/api/setup',form({code:'wrong'}))).status,403);
  let n=10;for(const bad of [{admins:[]},{admins:[form().admins[0]]},{admins:[form().admins[0],form().admins[0]]},{admins:[...form().admins,{name:'Three',email:'three@school.pk'}]},{session:'2026-28'},{session:'x'},{name:' '},{admins:[form().admins[0],{name:'X',email:'x@demo.invalid'}]}])assert.equal((await call(null,'POST','/api/setup',form(bad),'10.0.1.'+n++)).status,400,JSON.stringify(bad));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM schools').get().n,0);
  await mod.default.scheduled({cron:'*/15 * * * *',scheduledTime:Date.now()},env);
 });
 await t.test('it creates the school, its director, one administrator and the approval rules',async()=>{
  const r=await call(null,'POST','/api/setup',form(),'10.0.0.2');assert.equal(r.status,201,JSON.stringify(r.data));people=r.data.administrators;assert.equal(people.length,2);assert.equal(db.prepare('SELECT u.email e FROM school_director d JOIN users u ON u.id=d.user_id').get().e,'one@school.pk');assert.deepEqual({...db.prepare('SELECT single_admin,family_login FROM approval_policy').get()},{single_admin:1,family_login:0});
  assert.deepEqual({...db.prepare('SELECT name,session,demo FROM schools').get()},{name:'Real School',session:'2026–27',demo:0});assert.equal(db.prepare('SELECT COUNT(*) n FROM finance_control_policy').get().n+db.prepare('SELECT COUNT(*) n FROM access_control_policy').get().n,2);
  assert.deepEqual((await call(null,'GET','/api/setup')).data,{needed:false});assert.equal((await call(null,'POST','/api/setup',form(),'10.0.0.3')).status,404);
 });
 await t.test('the director signs in, and real addresses are required',async()=>{
  const [a]=people,pw='a-long-real-password-1';assert.equal((await call('a','POST','/api/login',{email:a.email,password:a.temporary_password})).status,200);
  assert.equal((await call('a','GET','/api/students')).status,403);assert.equal((await call('a','POST','/api/account/change-password',{current_password:a.temporary_password,new_password:pw})).status,200);
  const m=await call('a','POST','/api/account/mfa/start',{current_password:pw});assert.equal(m.status,200,JSON.stringify(m.data));assert.equal((await call('a','POST','/api/account/mfa/confirm',{code:await mod.mfaCode(m.data.secret,Math.floor(Date.now()/30000))})).status,200);
  assert.equal((await call('a','GET','/api/me')).data.school.demo,0);
  const add=email=>call('a','POST','/api/admin/accounts',{name:'New Teacher',email,role:'teacher'});
  for(const bad of ['t@demo.invalid','t@example.com','t@x.test'])assert.equal((await add(bad)).status,400,bad);assert.equal((await add('teacher@school.pk')).status,201);
  const c=await call('a','POST','/api/admin/accounts',{name:'Cash Office',email:'cash@school.pk',role:'accountant',reason:'Fee counter'});assert.equal(c.status,201,JSON.stringify(c.data));assert.equal(c.data.pending_approval,undefined);
  assert.equal((await call('a','POST','/api/institution/operations-run',{})).status,200);
 });
 await t.test('the page and the health check follow the mode and the secret',async()=>{
  assert.match((await call(null,'GET','/')).data,/data-mode="production"/);
  env.AUTH_PEPPER='z'.repeat(64);const h=await call(null,'GET','/health');assert.equal(h.status,503);assert.equal(h.data.ok,false);env.AUTH_PEPPER=PEPPER;assert.equal((await call(null,'GET','/health')).status,200);
 });
 await t.test('the database refuses to change its mode or take a synthetic school',()=>{
  for(const sql of ["UPDATE deployment_mode SET mode='staging'","UPDATE deployment_mode SET secret_check='x'",'DELETE FROM deployment_mode',"INSERT INTO schools VALUES('d','Demo','C','2026–27',1)",'UPDATE schools SET demo=1'])assert.throws(()=>db.exec(sql),/constraint failed/,sql);
 });
});
test('staging and production cannot be mixed',async()=>{
 const kit=await start({only:['admin1']}),wrong=await live({database:kit.db});
 assert.equal((await wrong.call(null,'GET','/health')).status,503);assert.deepEqual((await wrong.call(null,'GET','/api/setup')).data,{needed:false});assert.equal((await wrong.call('x','POST','/api/login',{email:'admin1@demo.invalid',password:'synthetic-password-1234'})).status,401);
 assert.deepEqual((await kit.call(null,'GET','/api/setup')).data,{needed:false});assert.equal((await kit.call(null,'POST','/api/setup',form())).status,404);assert.doesNotMatch((await kit.call(null,'GET','/')).data,/data-mode/);
 const other=await live({mode:'staging'});assert.equal((await other.call(null,'GET','/health')).status,503,'a staging Worker on a production database');
});
test('setup stays closed without a strong code',async()=>{for(const SETUP_CODE of [undefined,'short']){const {call}=await live({env:{SETUP_CODE}});assert.deepEqual((await call(null,'GET','/api/setup')).data,{needed:false});assert.equal((await call(null,'POST','/api/setup',form())).status,404)}});
test('setup attempts are limited',async()=>{const {call}=await live();let last;for(let i=0;i<9;i++)last=await call(null,'POST','/api/setup',form({code:'guess'+i}));assert.equal(last.status,429)});
test('the staging database keeps its school and stays staging',()=>{
 const db=emptyDatabase(7);db.exec("INSERT INTO schools VALUES('"+S+"','Synthetic','Main','2026–27',1)");migrate(db,8,8);assert.equal(db.prepare('SELECT mode FROM deployment_mode').get().mode,'staging');assert.throws(()=>db.exec("UPDATE deployment_mode SET mode='production'"),/fixed/);
});
