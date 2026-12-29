// A D1 export lists rows before their parents. The rewritten file must load with every rule switched on.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readBackup,restorable} from '../backup.mjs';
import {start,month} from './harness.mjs';
test('a D1 style export becomes a restorable backup with the same data',async()=>{
 const {db,call}=await start();assert.equal((await call('accountant','POST','/api/challans/generate',{month,due_date:month+'-28'})).status,201);
 const all=db.prepare("SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY name").all(),lit=v=>v===null?'NULL':typeof v==='string'?"'"+v.replaceAll("'","''")+"'":v;
 const raw=['PRAGMA defer_foreign_keys=TRUE;'];for(const t of all.filter(o=>o.type==='table')){raw.push(t.sql+';');for(const r of db.prepare(`SELECT * FROM "${t.name}"`).all())raw.push(`INSERT INTO "${t.name}" VALUES(${Object.values(r).map(lit).join(',')});`)}
 for(const k of ['index','trigger','view'])raw.push(...all.filter(o=>o.type===k).map(o=>o.sql+';'));
 const load=sql=>{const x=new DatabaseSync(':memory:');x.exec('PRAGMA foreign_keys=ON;BEGIN;'+sql+'COMMIT;');return x};
 assert.throws(()=>load(raw.join('\n')),/no such table|mismatch/,'the raw export cannot be restored');
 const b=readBackup(raw.join('\n'));assert.equal(b.broken,0);const copy=load(restorable(b));
 for(const t of Object.keys(b.counts))assert.deepEqual(copy.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all().length,db.prepare(`SELECT COUNT(*) n FROM "${t}"`).get().n,t);
 assert.deepEqual(copy.prepare('SELECT * FROM challans ORDER BY id').all(),db.prepare('SELECT * FROM challans ORDER BY id').all());
 assert.deepEqual(copy.prepare('SELECT * FROM users ORDER BY id').all(),db.prepare('SELECT * FROM users ORDER BY id').all());
 assert.equal(copy.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger'").get().n,db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger'").get().n);
});
