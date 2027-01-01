// The dark appearance is derived from style.css at build time. Printed pages must never be touched by it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {darkFrom} from '../dark.mjs';
test('dark rules flip surfaces and text but leave print and documents alone',()=>{
 const d=darkFrom(':root{--a:#fff}.card{background:#fff;color:#192037;padding:4px}.document{background:#fff}@media print{.x{color:#000}}@media(max-width:9px){.y{color:#111}}@keyframes k{to{color:#000}}');
 assert.match(d,/^@media screen and \(prefers-color-scheme:dark\)/);const light=p=>Number(d.match(p)[1]);
 assert.ok(light(/\.card\{background:hsl\(\d+ \d+% (\d+)%/)<20);assert.ok(light(/\.card\{background:[^;]+;color:hsl\(\d+ \d+% (\d+)%/)>75);
 assert.match(d,/@media\(max-width:9px\)\{\.y/);assert.doesNotMatch(d,/\.document|\.x\{|keyframes|padding|--a/);
 const real=darkFrom(readFileSync(new URL('../public/style.css',import.meta.url),'utf8'));assert.equal((real.match(/{/g)||[]).length,(real.match(/}/g)||[]).length);
});
test('school colours are readable and problems never share the red of the main action',()=>{
 const css=readFileSync(new URL('../public/design.css',import.meta.url),'utf8'),blocks=[...css.matchAll(/:root\{([^}]*)\}/g)].slice(0,2).map(m=>Object.fromEntries([...m[1].matchAll(/--([\w-]+):(#[0-9a-f]{3,6})/g)].map(x=>[x[1],x[2].length===4?'#'+[...x[2].slice(1)].map(c=>c+c).join(''):x[2]])));
 const light=h=>{const [r,g,b]=[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255).map(v=>v<=.03928?v/12.92:((v+.055)/1.055)**2.4);return .2126*r+.7152*g+.0722*b},ratio=(a,b)=>{const [x,y]=[light(a),light(b)].sort((m,n)=>n-m);return (x+.05)/(y+.05)};
 for(const c of [blocks[0],{...blocks[0],...blocks[1]}]){
  for(const [front,back] of [['ink','page'],['ink','cell'],['muted','page'],['muted','cell'],['text','cell'],['text','brand-soft'],['gold-text','gold-soft'],['on-solid','solid'],['good','good-soft'],['warn','warn-soft'],['bad','bad-soft'],['calm','calm-soft']])assert.ok(ratio(c[front],c[back])>=4.5,front+' on '+back+' '+ratio(c[front],c[back]).toFixed(2));
  for(const k of ['good','warn','bad','calm'])assert.ok(ratio('#ffffff',c[k+'-solid'])>=4.5,k);assert.notEqual(c.solid,c['bad-solid']);
 }
});
