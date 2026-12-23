import { openDb, transact } from './db.mjs';
import { hashPassword } from './security.mjs';
import { fileURLToPath } from 'node:url';
export function seedDemo(db,password){
 if(typeof password!=='string'||password.length<14||password.length>128)throw new Error('TKS_DEMO_PASSWORD must be 14–128 characters.');
 if(db.prepare('SELECT COUNT(*) AS n FROM schools').get().n)throw new Error('Refusing to seed a nonempty school database.');
 const now='2026-12-23',s='demo-tks',roles=['admin','accountant','teacher','student','parent'];
 return transact(db,()=>{
 db.prepare('INSERT INTO schools(id,name,campus,session,demo) VALUES(?,?,?,?,1)').run(s,'The Knowledge School','Demo Campus','2026–27');
 const grades=['Nursery','KG',...Array.from({length:10},(_,i)=>'Grade '+(i+1))];
 const classes=grades.flatMap((grade,i)=>(i>=8?['A','B']:['A']).map(section=>({id:'cl-'+i+section,grade,section,fee:3500+i*250})));
 let n=1, demoStudent;
 for(const c of classes){db.prepare('INSERT INTO classes VALUES(?,?,?,?,?,?,?)').run(c.id,s,c.grade,c.section,'Room '+c.id.slice(3),30,c.fee);
 for(let j=1;j<=6;j++){const id='st-'+n, name='Demo Student '+String(n).padStart(3,'0');db.prepare('INSERT INTO students VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,s,c.id,'DEMO-'+String(n).padStart(4,'0'),name,'Demo Guardian '+n,String(j).padStart(2,'0'),'active',j===3?500:0,'2026-08-15'); if(c.id==='cl-9A'&&j===1)demoStudent=id;n++}}
 for(const role of roles){db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?,1)').run('u-'+role,s,role+'@demo.invalid','Demo '+role,role,hashPassword(password),['student','parent'].includes(role)?demoStudent:null)}
 db.prepare('INSERT INTO teacher_classes VALUES(?,?,?)').run(s,'u-teacher','cl-9A');
 for(const st of db.prepare('SELECT * FROM students').all()){const c=classes.find(x=>x.id===st.class_id),id='ch-'+st.id;db.prepare('INSERT INTO challans VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,s,st.id,c.id,'DEMO-202612-'+st.admission_no.slice(5),'2026-12','2026-12-10',c.fee,st.concession,now);
 if(Number(st.id.slice(3))%3===0){const amount=c.fee-st.concession;db.prepare('INSERT INTO payments VALUES(?,?,?,?,?,?,?,?,?,?)').run('p-'+st.id,s,id,'RC-'+st.id,amount,'2026-12-09','Cash','Synthetic seed','u-accountant',now)}
 db.prepare('INSERT INTO attendance VALUES(?,?,?,?,?,?,?)').run(s,st.id,now,Number(st.id.slice(3))%12===0?'Absent':'Present','Manual','u-admin',now)}
 db.prepare('INSERT INTO exams VALUES(?,?,?,?,?,?,?)').run('ex-demo',s,'cl-9A','December assessment','Term 1','2026-12-18',1);
 for(const [i,name] of ['English','Mathematics','Science','Urdu'].entries()){const id='sub-'+i;db.prepare('INSERT INTO exam_subjects VALUES(?,?,?,?,?)').run(id,s,'ex-demo',name,100);for(const st of db.prepare('SELECT id FROM students WHERE class_id=?').all('cl-9A'))db.prepare('INSERT INTO marks VALUES(?,?,?,?)').run(s,id,st.id,72+i*5+(Number(st.id.slice(3))%7))}
 return {classes:classes.length,students:n-1,accounts:roles.map(r=>r+'@demo.invalid')};
 });
}
if(process.argv[1]===fileURLToPath(import.meta.url)){try{const db=openDb();console.log(seedDemo(db,process.env.TKS_DEMO_PASSWORD));db.close()}catch(e){console.error(e.message);process.exitCode=1}}
