// Proves the checker catches the mistakes it is there for. Needs "npm ci"; skipped without it.
import test from 'node:test';
import assert from 'node:assert/strict';
const tools=await import('../check.mjs').catch(e=>{if(e.code==='ERR_MODULE_NOT_FOUND')return null;throw e});
const add=(file,code)=>(name,text)=>name===file?text+code+'\n':text;
test('the Worker source passes lint and type checks',{skip:!tools},async()=>assert.deepEqual(await tools.check(),[]));
test('common mistakes are reported with their file',{skip:!tools},async()=>{
 const cases=[
  ["async function zz(db){db.batch([]);return 1}",/await-db/],
  ["async function zz(db){const s=await db.one('SELECT 1'),r=db.one('SELECT 2');if(r)return s}",/await-db/],
  ["async function zy(){return 1}\nasync function zz(){zy()}",/no-floating-promises/],
  ["async function zy(){return false}\nasync function zz(){if(zy())return 1}",/no-misused-promises|TS2801/],
  ["function zz(){return amuont+1}",/no-undef/],
  ["function zz(){return new URL('https://a.b').serachParams}",/TS2551|TS2339/],
  ["function operationsAssessment(){}",/no-redeclare|TS2393/]];
 for(const [code,rule] of cases){const found=await tools.check(add('06-finance.js',code));assert.ok(found.some(x=>rule.test(x)&&x.startsWith('worker/src/')),code+'\n'+found.join('\n'))}
});
