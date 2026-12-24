import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
test('academic migration preserves existing school and billing records',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  const schema=readFileSync(new URL('../db/schema.sql',import.meta.url),'utf8');
  db.exec(schema.split('-- Academic operations;')[0]);
  db.exec("INSERT INTO schools VALUES('s','Synthetic School','Demo','2026–27',1); INSERT INTO classes VALUES('c','s','Grade 1','A','Room A',30,5000); INSERT INTO students VALUES('p','s','c','P1','Demo pupil','Demo guardian','1','active',500,'2026-08-01'); INSERT INTO challans VALUES('invoice','s','p','c','DEMO-1','2026-12','2026-12-10',5000,500,'2026-12-01');");
  const old=db.prepare("SELECT * FROM challans WHERE id='invoice'").get();
  const migration=readFileSync(new URL('../db/migrations/0001_academic_operations.sql',import.meta.url),'utf8');
  for(const sql of migration.split('--> statement-breakpoint'))db.exec(sql);
  assert.deepEqual(db.prepare("SELECT * FROM challans WHERE id='invoice'").get(),old);
  assert.equal(db.prepare("SELECT count(*) AS n FROM school_homework").get().n,0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM school_timetable").get().n,0);
  const adminMigration=readFileSync(new URL('../db/migrations/0002_admin_lifecycle.sql',import.meta.url),'utf8');
  for(const sql of adminMigration.split('--> statement-breakpoint'))db.exec(sql);
  assert.deepEqual(db.prepare("SELECT * FROM challans WHERE id='invoice'").get(),old);
  assert.equal(db.prepare("SELECT count(*) AS n FROM student_lifecycle_events").get().n,0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM staff_profiles").get().n,0);
  const batchMigration=readFileSync(new URL('../db/migrations/0003_admin_batches.sql',import.meta.url),'utf8');
  for(const sql of batchMigration.split('--> statement-breakpoint'))db.exec(sql);
  assert.deepEqual(db.prepare("SELECT * FROM challans WHERE id='invoice'").get(),old);
  assert.equal(db.prepare("SELECT count(*) AS n FROM admin_batch_runs").get().n,0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM account_onboarding").get().n,0);
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
 }finally{db.close()}
});
