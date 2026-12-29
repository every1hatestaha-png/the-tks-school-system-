// Runs the built Worker against an in-memory SQLite database shaped like D1. Synthetic data only.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from '../build.mjs';
export const S='S1',PASSWORD='synthetic-password-1234';
export const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Karachi'}),month=today.slice(0,7);
export function emptyDatabase(){const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');db.exec(readFileSync(new URL('../migrations/0001_baseline_0_30_0.sql',import.meta.url),'utf8'));return db}
function d1(db){
 const exec=(sql,p)=>{const s=db.prepare(sql);if(s.columns().length){const results=s.all(...p);return {results,meta:{changes:Number(db.prepare('SELECT changes() c').get().c)}}}return {results:[],meta:{changes:Number(s.run(...p).changes)}}};
 const make=(sql,p=[])=>({bind:(...a)=>make(sql,a),all:async()=>exec(sql,p),run:async()=>exec(sql,p),first:async()=>db.prepare(sql).get(...p)??null});
 return {prepare:sql=>make(sql),async batch(list){db.exec('BEGIN');try{const out=[];for(const s of list)out.push(await s.all());db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e}}};
}
export async function start({students=12}={}){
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
 db.exec('COMMIT');
 const origin='https://local.test',env={DB:d1(db),AUTH_PEPPER:pepper},cookies={};
 async function call(who,method,path,body,{ip='10.0.0.1',from=origin}={}){
  const headers={'cf-connecting-ip':ip,origin:from};if(cookies[who])headers.cookie=cookies[who];if(body!==undefined)headers['content-type']='application/json';
  const r=await mod.default.fetch(new Request(origin+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)}),env),raw=await r.text();
  let data;try{data=JSON.parse(raw)}catch{data=raw}
  return {status:r.status,data,headers:r.headers};
 }
 async function login(who){const r=await call(null,'POST','/api/login',{email:who+'@demo.invalid',password:PASSWORD});if(r.status!==200)throw Error('Login failed for '+who+': '+JSON.stringify(r.data));cookies[who]=r.headers.get('set-cookie').split(';')[0]}
 for(const who of ['admin1','admin2','accountant','teacher','parent','foreign'])await login(who);
 return {db,call,ins};
}
