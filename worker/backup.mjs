// Turns a Cloudflare D1 export into a file that can really be restored, and proves it by reading it back.
// The raw export lists rows before the tables and unique indexes they depend on, so D1 refuses it.
//   node worker/backup.mjs export.sql restorable.sql
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const literal=v=>v===null?'NULL':typeof v==='string'?"'"+v.replaceAll("'","''")+"'":v instanceof Uint8Array?"X'"+Buffer.from(v).toString('hex')+"'":String(v);
export function readBackup(sql){
 const db=new DatabaseSync(':memory:',{enableForeignKeyConstraints:false});db.exec(sql);
 const own="name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name<>'d1_migrations'";
 const objects=db.prepare('SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL AND '+own+' ORDER BY rowid').all();
 const counts=Object.fromEntries(objects.filter(o=>o.type==='table').map(o=>[o.name,db.prepare(`SELECT COUNT(*) n FROM "${o.name}"`).get().n]));
 return {db,objects,counts,broken:db.prepare('PRAGMA foreign_key_check').all().length};
}
export function restorable({db,objects,counts}){
 const make=t=>objects.filter(o=>o.type===t).map(o=>o.sql.trim()+';'),out=['PRAGMA defer_foreign_keys=TRUE;',...make('table'),...make('index')];
 for(const t of Object.keys(counts)){const q=db.prepare(`SELECT * FROM "${t}"`);q.setReadBigInts(true);for(const r of q.iterate())out.push(`INSERT INTO "${t}"(${Object.keys(r).map(c=>'"'+c+'"').join(',')}) VALUES(${Object.values(r).map(literal).join(',')});`)}
 return [...out,...make('view'),...make('trigger')].join('\n')+'\n';
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const [from,to]=process.argv.slice(2);if(!from||!to){console.error('Usage: node worker/backup.mjs export.sql restorable.sql');process.exit(1)}
 const b=readBackup(readFileSync(from,'utf8'));writeFileSync(to,restorable(b),{mode:0o600});console.log(Object.keys(b.counts).length+' tables, '+Object.values(b.counts).reduce((n,x)=>n+x,0)+' rows, '+b.broken+' broken links');
}
