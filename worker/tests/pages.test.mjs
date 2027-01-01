// Page memory in the portal: fast to return to, never kept after a change, sign-out or five minutes.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8'),config=readFileSync(new URL('../../wrangler.jsonc',import.meta.url),'utf8');
const from=app.indexOf('const pageMemory='),code=app.slice(from,app.indexOf('async function load()',from));
function memory(){const box={me:{id:'u1'},childId:'',clock:1000,api:async()=>({n:1})};box.Date={now:()=>box.clock};vm.createContext(box);vm.runInContext(code,box);return box}
const same=(a,b)=>assert.deepEqual(JSON.parse(JSON.stringify(a)),b);
test('a remembered page is a separate copy and belongs to one account and child',()=>{
 const m=memory();m.remember('/fees',{rows:[1]});m.recall('/fees').rows.push(2);same(m.recall('/fees'),{rows:[1]});
 m.childId='s2';assert.equal(m.recall('/fees'),null);m.childId='';m.me={id:'u2'};assert.equal(m.recall('/fees'),null);
});
test('remembered pages expire, stay within the size limit and are dropped by a change',async()=>{
 const m=memory();m.remember('/a',{n:1});m.clock+=5*60*1000+1;assert.equal(m.recall('/a'),null);
 for(let i=0;i<12;i++)m.remember('/big'+i,'x'.repeat(900000));assert.equal(m.recall('/big0'),null);assert.ok(m.recall('/big11'));m.remember('/huge','x'.repeat(2e6));assert.equal(m.recall('/huge'),null);
 m.forgetPages();assert.equal(m.recall('/big11'),null);
 let answer;m.api=()=>new Promise(r=>answer=r);const late=m.fetchAndRemember('/a');m.forgetPages();answer({n:'old'});await late;assert.equal(m.recall('/a'),null,'an answer from before the change is not kept');
});
test('saving and signing out empty the memory, and the Worker runs beside its database',()=>{
 assert.equal(app.match(/if\(mutation\)forgetPages\(\)/g)?.length,2);assert.match(app,/function clearWorkspace\(\)\{forgetPages\(\)/);assert.doesNotMatch(code,/localStorage|sessionStorage|indexedDB|caches/);
 assert.match(config,/"placement": \{ "region": "aws:ap-southeast-1" \}/);
});
test('a group of actions never swallows an action that is handled further down',()=>{
 const start=app.search(/(async )?function act\(/),body=app.slice(start,app.indexOf('\nfunction ',start+20)>0?app.indexOf('\nfunction ',start+20):undefined),groups=[...body.matchAll(/cmd\.startsWith\('(\w+)'\)((?:&&cmd!=='\w+')*)\)return/g)];
 assert.ok(groups.length>=8,'action groups found');const hidden=[];
 for(const g of groups)for(const m of body.slice(g.index).matchAll(/cmd==='(\w+)'/g))if(m[1].startsWith(g[1])&&!g[2].includes("'"+m[1]+"'"))hidden.push(g[1]+' hides '+m[1]);
 assert.deepEqual(hidden,[]);
});
