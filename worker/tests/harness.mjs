// Runs the built Worker against an in-memory SQLite database shaped like D1. Synthetic data only.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from '../build.mjs';
export const S='S1',PASSWORD='synthetic-password-1234';
export const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Karachi'}),month=today.slice(0,7);
const migrations=readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>/^\d{4}_.*\.sql$/.test(f)).sort();
export const migrate=(db,from=1,to=migrations.length)=>{for(const f of migrations.slice(from-1,to))db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));return db};
export function emptyDatabase(to){const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');return migrate(db,1,to)}
export function d1(db){
 const exec=(sql,p)=>{const s=db.prepare(sql);if(s.columns().length){const results=s.all(...p);return {results,meta:{changes:Number(db.prepare('SELECT changes() c').get().c)}}}return {results:[],meta:{changes:Number(s.run(...p).changes)}}};
 const make=(sql,p=[])=>({bind:(...a)=>make(sql,a),all:async()=>exec(sql,p),run:async()=>exec(sql,p),first:async()=>db.prepare(sql).get(...p)??null});
 return {prepare:sql=>make(sql),async batch(list){db.exec('BEGIN');try{const out=[];for(const s of list)out.push(await s.all());db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e}}};
}
export async function start({students=12,only=null}={}){
 const {out}=await build(join(await mkdtemp(join(tmpdir(),'tks-worker-')),'worker.mjs'));
 const mod=await import(pathToFileURL(out)),db=emptyDatabase(),pepper='x'.repeat(64),hash=await mod.credentialProvider(pepper).hash(PASSWORD);
 const ins=(t,...v)=>db.prepare('INSERT INTO '+t+' VALUES('+v.map(()=>'?').join(',')+')').run(...v);
 db.exec('BEGIN');
 ins('schools',S,'Synthetic School','Main','2026–27',1);ins('schools','S2','Other School','Main','2026–27',1);
 for(const [id,g] of [['c1','Grade 1'],['c2','Grade 2']])ins('classes',id,S,g,'A','Room '+id,500,5000);
 ins('classes','x1','S2','Grade 1','A','R',30,900);ins('students','xs','S2','x1','X1','Foreign','G','1','active',0,'2026-01-01');
 for(let i=0;i<students;i++)ins('students','s'+i,S,i%2?'c2':'c1','ADM'+i,'Student '+i,'Guardian '+i,String(i),'active',0,'2026-01-01');
 for(const [id,role,student,school] of [['admin1','admin',null,S],['admin2','admin',null,S],['accountant','accountant',null,S],['teacher','teacher',null,S],['parent','parent','s0',S],['foreign','admin',null,'S2']])ins('users',id,school,id+'@demo.invalid',id,role,hash,student,1);
 ins('teacher_classes',S,'teacher','c1');ins('finance_control_policy',...db.prepare('SELECT * FROM pragma_table_info(\'finance_control_policy\')').all().map(c=>c.name==='school_id'?S:/INT/.test(c.type)?1:c.name.endsWith('_by')?'admin1':'2026-12-01T00:00:00.000Z'));

 // New schools turn the policy on after their first accounts exist.
 for(const s of [S,'S2'])ins('access_control_policy',s);
 db.exec('COMMIT');
const origin='https://local.test',env={DB:d1(db),AUTH_PEPPER:pepper},jars={},secrets={};
 async function call(who,method,path,body,{ip='10.0.0.1',from=origin,child}={}){
  const headers={'cf-connecting-ip':ip,origin:from,...(child?{'x-tks-student':child}:{})},jar=who?(jars[who]??={}):{};
  if(Object.keys(jar).length)headers.cookie=Object.entries(jar).map(([k,v])=>k+'='+v).join('; ');if(body!==undefined)headers['content-type']='application/json';
  const r=await mod.default.fetch(new Request(origin+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)}),env),raw=await r.text();
  for(const c of r.headers.getSetCookie()){const [k,v]=c.split(';')[0].split('=');if(v)jar[k]=v;else delete jar[k]}
  let data;try{data=JSON.parse(raw)}catch{data=raw}
  return {status:r.status,data,headers:r.headers};
 }
 // Codes are single use, so tests that need several move the stored counter back first.
 const code=async who=>{db.prepare('UPDATE mfa_factors SET last_step=0 WHERE user_id=?').run(who);return mod.mfaCode(secrets[who],Math.floor(Date.now()/30000))};
 async function enrol(who,password=PASSWORD){
  const a=await call(who,'POST','/api/account/mfa/start',{current_password:password});if(a.status!==200)throw Error('MFA start '+who+': '+JSON.stringify(a.data));
  secrets[who]=a.data.secret;const b=await call(who,'POST','/api/account/mfa/confirm',{code:await mod.mfaCode(a.data.secret,Math.floor(Date.now()/30000))});
  if(b.status!==200)throw Error('MFA confirm '+who+': '+JSON.stringify(b.data));return b.data.recovery_codes;
 }
 const login=(who,extra={},options)=>call(who,'POST','/api/login',{email:who+'@demo.invalid',password:PASSWORD,...extra},options);
 for(const who of only||['admin1','admin2','accountant','teacher','parent','foreign']){const r=await login(who);if(r.status!==200)throw Error('Login '+who+': '+JSON.stringify(r.data));if(['admin1','admin2','accountant','foreign'].includes(who)&&!only)await enrol(who)}
 return {db,call,ins,login,enrol,code,mod,jars,secrets};
}
