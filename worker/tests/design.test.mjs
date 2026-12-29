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
