import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {build} from '../build.mjs';
import {emptyDatabase} from './harness.mjs';
const read=async f=>JSON.parse(await readFile(new URL(f,import.meta.url),'utf8'));
test('the build matches the recorded release bundle',async()=>{
 const r=await build(join(await mkdtemp(join(tmpdir(),'tks-release-')),'worker.mjs')),lock=await read('../release.lock.json');
 assert.equal(r.sha256,lock.bundle_sha256,'Bundle changed. If intended, update worker/release.lock.json in the same commit.');
});
test('the baseline migration recreates the recorded schema',async()=>{
 const db=emptyDatabase(1),rows=db.prepare("SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'").all();
 const actual=Object.fromEntries(rows.map(x=>[x.type+':'+x.name,createHash('sha256').update(x.sql).digest('hex')]));
 assert.deepEqual(actual,await read('./schema.lock.json'));
 const n=t=>rows.filter(x=>x.type===t).length;
 assert.deepEqual([n('table'),n('view'),n('trigger'),n('index')],[62,35,165,50]);
 assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);db.close();
});
