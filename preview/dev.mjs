// Local synthetic-only preview runner for development and UI QA.
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
const dir=await mkdtemp(join(tmpdir(),'tks-local-preview-')),file=join(dir,'index.mjs');
execFileSync(process.execPath,['preview/build.mjs',file]);
const {default:worker}=await import(pathToFileURL(file));
const db=new DatabaseSync(':memory:');
db.exec(await readFile(new URL('../db/schema.sql',import.meta.url),'utf8'));
const DB={prepare(query){return {bind(...params){const st=db.prepare(query);return {all:async()=>({results:st.all(...params)}),first:async()=>st.get(...params)??null,run:async()=>({meta:{changes:Number(st.run(...params).changes)}})}}}},async batch(stmts){db.exec('BEGIN');try{const r=[];for(const s of stmts)r.push(await s.run());db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}};
const server=createServer(async(req,res)=>{
 try{
  let chunks=[];for await(const ch of req)chunks.push(ch);
  let protocol=req.headers['x-forwarded-proto']==='https'?'https':'http',host=req.headers['x-forwarded-host']||req.headers.host;
  let headers=new Headers(req.headers);const request=new Request(protocol+'://'+host+req.url,{method:req.method,headers,...(!['GET','HEAD'].includes(req.method)?{body:Buffer.concat(chunks)}:{})});
  const response=await worker.fetch(request,{DB});for(const [k,v] of response.headers){res.setHeader(k,k==='set-cookie'&&protocol==='http'?v.replace('; Secure',''):v)}
  res.writeHead(response.status);res.end(Buffer.from(await response.arrayBuffer()));
 }catch(e){console.error(e);res.writeHead(500);res.end('Local preview error')}
});
const arg=process.argv.indexOf('--port');const port=Number(arg>=0?process.argv[arg+1]:process.env.PORT||3000);
server.listen(port,'0.0.0.0',()=>console.log('Local synthetic TKS preview listening on '+port));
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>server.close(async()=>{db.close();await rm(dir,{recursive:true,force:true});process.exit(0)}));
