// Releases this Worker to staging, or to production with --production: checks, backup, missing migrations, deploy, then a live health check.
//   node worker/release.mjs           checks only, changes nothing
//   node worker/release.mjs --apply   does the release
//   node worker/release.mjs --backup  saves a checked backup and stops
// It is safe to run again: finished steps are skipped. The backup holds private data and is never committed.
// On GitHub the log is public: record counts and signed links stay out of it, and the backup is checked, then deleted.
import {spawnSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from './build.mjs';
import {readBackup,restorable} from './backup.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),apply=process.argv.includes('--apply'),backupOnly=process.argv.includes('--backup'),ci=!!process.env.GITHUB_ACTIONS,local=process.argv.includes('--local'),where=local?'--local':'--remote',production=process.argv.includes('--production'),target=production?'production':'staging',DB='tks-erp-'+target,win=process.platform==='win32';
const hide=m=>ci?String(m).replace(/https?:\/\/\S*\?\S*/g,'[link hidden]').replace(/\d+ (?=students|users|challans|payments|marks|attendance|audit)/g,'').replace(/ but the database has \d+/,' but the database differs').replace(/\{[^}]*\}/g,'[counts hidden]'):m;
const stop=m=>{if(ci)rmSync(join(root,'backups'),{recursive:true,force:true});console.error('\nSTOPPED: '+hide(m));process.exit(1)},say=m=>console.log('\n> '+m);
function wrangler(args,{show=false}={}){
 const a=['--yes','wrangler@4',...args,...(production?['--env','production']:[])].map(x=>win&&/[\s"'()*,;|&<>]/.test(x)?'"'+x+'"':x),r=spawnSync('npx',a,{cwd:root,encoding:'utf8',shell:win,maxBuffer:1<<28,stdio:['inherit','pipe',show?'inherit':'pipe'],env:{...process.env,WRANGLER_SEND_METRICS:'false'}});
 if(show)process.stdout.write(r.stdout||'');
 if(r.error||r.status)stop('wrangler '+args.slice(0,3).join(' ')+' failed.\n'+(r.error?.message||'')+(show?'':(r.stderr||'')+(r.stdout||'')));
 return r.stdout;
}
const query=sql=>{const out=wrangler(['d1','execute',DB,where,'--json','--command',sql]);return JSON.parse(out.slice(out.search(/\[\s*\{/)))[0].results};
// Each migration is recognised by the last new object it creates, because this database predates a migration table.
const folder=join(root,'worker','migrations'),seen=new Set(),migrations=readdirSync(folder).filter(f=>/^\d{4}_.*\.sql$/.test(f)).sort().map(name=>{
 const file=join(folder,name),made=[...readFileSync(file,'utf8').matchAll(/^CREATE (?:UNIQUE )?(?:TABLE|INDEX|VIEW|TRIGGER) (\w+)/gm)].map(m=>m[1]),mark=made.filter(n=>!seen.has(n)).at(-1);made.forEach(n=>seen.add(n));return {name,mark};
});

say('Checking the build');
const lock=JSON.parse(readFileSync(join(root,'worker','release.lock.json'),'utf8')),{sha256}=await build(join(root,'dist','worker.mjs'));
if(sha256!==lock.bundle_sha256)stop('The build does not match release.lock.json. Run "git status" and use a clean checkout.');
console.log('Release '+lock.release+' matches its recorded hash.');

if(production&&!local&&/00000000-0000-0000-0000-000000000000/.test(readFileSync(join(root,'wrangler.jsonc'),'utf8')))stop('Create the production database and write its id in wrangler.jsonc first.');
say('Checking the database ('+target+')');
const have=new Set(query("SELECT name FROM sqlite_master WHERE type IN('table','index','view','trigger')").map(x=>x.name));
for(const n of [...have])if(/^(sqlite_|_cf_|d1_)/.test(n))have.delete(n);
// Only an empty production database gets the baseline. Everything else must already be a school database of the right kind.
const fresh=production&&!have.size;
if(!fresh){
 if(!have.has('schools')||!have.has('finance_period_closures'))stop('This is not the school database. Check wrangler.jsonc.');
 if(query('SELECT COUNT(*) n FROM schools WHERE demo<>'+(production?0:1))[0].n)stop(production?'This database holds synthetic records. Production needs its own database.':'A school here is not marked as synthetic. Use --production for real records.');
 if(production&&query('SELECT mode FROM deployment_mode')[0]?.mode!=='production')stop('This database is not marked as production.');
 migrations.shift();
}
const missing=migrations.filter(m=>!have.has(m.mark)),first=migrations.indexOf(missing[0]);
if(missing.length&&missing.length!==migrations.length-first)stop('Migrations were applied out of order. Do not continue; check the database first.');
for(const m of migrations)console.log((missing.includes(m)?'to apply  ':'applied   ')+m.name);
if(!apply&&!backupOnly){console.log('\nChecks passed. Nothing was changed. Run again with --apply to release.');process.exit(0)}

if(fresh&&backupOnly)stop('The database is empty. There is nothing to back up.');
if(!fresh){
say('Saving a backup');
const backups=join(root,'backups');mkdirSync(backups,{recursive:true});
const name=target+'-'+new Date().toISOString().replace(/[:.]/g,'-')+'.sql',backup=join(backups,name),raw=join(backups,'raw-'+name);
wrangler(['d1','export',DB,where,'--output',join('backups','raw-'+name)]);if(!existsSync(raw))stop('The backup file was not written. Nothing was changed.');
const saved=readBackup(readFileSync(raw,'utf8')),live=query('SELECT '+['students','users','challans','payments','marks','attendance','audit'].map(t=>'(SELECT COUNT(*) FROM '+t+') '+t).join(','))[0];
for(const [t,n] of Object.entries(live))if(saved.counts[t]!==n&&!(t==='audit'&&saved.counts[t]<=n))stop('The backup has '+saved.counts[t]+' '+t+' but the database has '+n+'. Nothing was changed.');
if(saved.broken)stop('The backup has broken links between records. Nothing was changed.');
writeFileSync(backup,restorable(saved),{mode:0o600});if(JSON.stringify(readBackup(readFileSync(backup,'utf8')).counts)!==JSON.stringify(saved.counts))stop('The backup could not be read back. Nothing was changed.');rmSync(raw);
if(ci){rmSync(backup);console.log('Backup checked and deleted from this runner.')}else console.log('Backup checked: '+backup+' ('+Object.keys(saved.counts).length+' tables, '+Object.values(saved.counts).reduce((n,x)=>n+x,0)+' rows)');
if(backupOnly){console.log('\nBackup finished. Nothing was changed. Keep this file private.');process.exit(0)}
if(!local){const t=JSON.parse(wrangler(['d1','time-travel','info',DB,'--json']).replace(/^[^{]*/,''));if(!t.bookmark)stop('Cloudflare gave no restore point. Nothing was changed.');console.log('Restore point: '+t.bookmark+'\nTo undo the database changes: npx wrangler@4 d1 time-travel restore '+DB+' --bookmark='+t.bookmark)}
}
const counts=()=>query('SELECT (SELECT COUNT(*) FROM students) students,(SELECT COUNT(*) FROM users) users,(SELECT COUNT(*) FROM challans) challans,(SELECT COUNT(*) FROM payments) payments,(SELECT COUNT(*) FROM marks) marks,(SELECT COUNT(*) FROM attendance) attendance,(SELECT COUNT(*) FROM finance_journal) journal,(SELECT COALESCE(SUM(amount),0) FROM finance_journal) journal_total')[0],before=fresh?null:counts();

for(const m of missing){say('Applying '+m.name);wrangler(['d1','execute',DB,where,'--yes','--file',join('worker','migrations',m.name)]);if(!query("SELECT name FROM sqlite_master WHERE name='"+m.mark+"'").length)stop(m.name+' did not finish. Use the restore point above before trying again.');console.log('Done.')}
if(fresh){query("UPDATE deployment_mode SET mode='production' WHERE id=1");if(query('SELECT mode FROM deployment_mode')[0]?.mode!=='production')stop('The database could not be marked as production.')}
const after=counts();if(before&&JSON.stringify(before)!==JSON.stringify(after))stop('Record counts changed during the release.\nBefore '+JSON.stringify(before)+'\nAfter  '+JSON.stringify(after));
if(query('PRAGMA foreign_key_check').length)stop('The database has broken links between records.');
console.log('Records and ledger totals are unchanged'+(ci?'.':': '+JSON.stringify(after)));
if(local){console.log('\nLocal rehearsal passed. Nothing was deployed.');process.exit(0)}

// The password secret is written once. Replacing it would make every stored password useless.
let secrets=[],folderOfSecrets='';
if(production){
 say('Checking the secrets');
 const listed=spawnSync('npx',['--yes','wrangler@4','secret','list','--format','json','--env','production'],{cwd:root,encoding:'utf8',shell:win,env:{...process.env,WRANGLER_SEND_METRICS:'false'}});
 if(listed.status&&!/10007|does not exist|not found/i.test(listed.stderr+listed.stdout))stop('The secrets could not be listed.');
 const names=listed.status?[]:JSON.parse(listed.stdout.slice(listed.stdout.indexOf('['))).map(x=>x.name),give={};
 if(!names.includes('AUTH_PEPPER')){if(!fresh&&query('SELECT COUNT(*) n FROM schools')[0].n)stop('AUTH_PEPPER is missing although a school exists. Restore the original value by hand.');if((process.env.AUTH_PEPPER||'').length<64)stop('Set AUTH_PEPPER, at least 64 random characters, for the first release.');give.AUTH_PEPPER=process.env.AUTH_PEPPER}
 if(!query('SELECT COUNT(*) n FROM schools')[0].n){if((process.env.SETUP_CODE||'').length<24)stop('Set SETUP_CODE, at least 24 random characters, for the first release.');give.SETUP_CODE=process.env.SETUP_CODE}
 if(Object.keys(give).length){folderOfSecrets=mkdtempSync(join(tmpdir(),'tks-'));writeFileSync(join(folderOfSecrets,'s.json'),JSON.stringify(give),{mode:0o600});secrets=['--secrets-file',join(folderOfSecrets,'s.json')];process.on('exit',()=>rmSync(folderOfSecrets,{recursive:true,force:true}))}
 console.log(Object.keys(give).length?'Setting '+Object.keys(give).join(' and ')+'.':'Nothing to set.');
}
say('Deploying the Worker');
const out=wrangler(['deploy',...secrets],{show:true}),url=out.match(/https:\/\/[\w.-]+\.workers\.dev/)?.[0];
if(!url)stop('Deployed, but the address was not printed. Open /health yourself and check the release number.');
for(let i=0;;i++){let body;try{const r=await fetch(url+'/health');body=await r.text();if(r.ok&&JSON.parse(body).release===lock.release&&JSON.parse(body).environment===(production?'production':'authenticated synthetic staging')){console.log('\nLIVE: '+url+' is healthy on release '+lock.release+'.');break}}catch(e){body=String(e.message)}if(i>=20)stop('The new release is not answering at '+url+'/health. Last answer: '+body);await new Promise(r=>setTimeout(r,3000))}
