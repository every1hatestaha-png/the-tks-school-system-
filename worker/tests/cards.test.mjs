// ID cards, photos, and leaving and character certificates.
import test from 'node:test';
import assert from 'node:assert/strict';
import {start,S,today} from './harness.mjs';
const id=()=>crypto.randomUUID(),pic=n=>'data:image/jpeg;base64,/9j/'+'A'.repeat(n);
async function school(){
 const kit=await start(),{db,call}=kit,one=(q,...a)=>db.prepare(q).get(...a),ok=(r,s=201)=>{assert.equal(r.status,s,JSON.stringify(r.data));return r.data};
 db.prepare('INSERT INTO approval_policy VALUES(?,1,0)').run(S);db.prepare('INSERT INTO school_director VALUES(?,?)').run(S,'admin2');
 const send=(p,b,who='admin1')=>call(who,'POST',p,b),add=async x=>ok(await send('/api/students',{class_id:'c1',guardian:'Imran Khan',guardian_phone:'03001234567',relation:'Father',concession:0,admitted:'2024-04-01',...x})).id;
 return {...kit,one,ok,send,add,get:async(p,who='admin1')=>ok(await call(who,'GET',p),200)};
}
test('cards list a class with photos, and only the office sees them',async()=>{
 const {call,one,ok,send,add,get}=await school(),a=await add({name:'Zara Khan',admission_no:'N1',roll:'91',date_of_birth:'2018-04-02',gender:'Female',address:'House 1, Lahore'});
 const at='/api/students/'+a+'/photo';for(const bad of [undefined,'','data:image/png;base64,/9j/'+'A'.repeat(300),'data:image/jpeg;base64,/9j/'+'A'.repeat(300)+'"><script>',pic(95000),'https://x.test/a.jpg'])assert.equal((await send(at,{image:bad})).status,400);
 ok(await send(at,{image:pic(300)}));ok(await send(at,{image:pic(400)}));assert.equal(one('SELECT COUNT(*) n FROM student_photos').n,1);
 const row=(await get('/api/student-cards?class_id=c1')).find(r=>r.id===a);assert.equal(row.photo,pic(400));assert.equal(row.phone,'+923001234567');assert.equal(row.date_of_birth,'2018-04-02');
 assert.equal((await get('/api/student-cards?student_id='+a,'accountant')).length,1);assert.equal((await call('teacher','GET','/api/student-cards?class_id=c1')).status,403);assert.equal((await send(at,{image:null},'accountant')).status,403);
 assert.equal((await send(at,{image:pic(300)},'foreign')).status,404);assert.equal((await get('/api/student-cards?student_id='+a,'foreign')).length,0);assert.equal((await call('admin1','GET','/api/student-cards')).status,400);
 ok(await send(at,{image:null}),200);assert.equal((await get('/api/students/'+a+'/overview')).photo,null);
});
test('a character certificate is numbered, kept as written and can only be cancelled',async()=>{
 const {db,call,one,ok,send,add,get}=await school(),a=await add({name:'Zara Khan',admission_no:'N1',roll:'91'}),b=await add({name:'Ali Khan',admission_no:'N2',roll:'92',date_of_birth:'2017-01-05',gender:'Male'}),at=x=>'/api/students/'+x+'/certificate',body={kind:'character',conduct:'Good'};
 const key=id(),c=ok(await send(at(a),{...body,request_id:key,gender:'Female',date_of_birth:'2018-04-02'}));assert.equal(c.number,'CC-'+today.slice(0,4)+'-0001');assert.equal(c.details.guardian,'Imran Khan');assert.equal(c.details.relation,'Father');assert.equal(c.details.left_on,null);
 assert.equal(one('SELECT date_of_birth d FROM student_profiles WHERE student_id=?',a).d,'2018-04-02','a missing birthday goes into the record');
 assert.equal(ok(await send(at(a),{...body,request_id:key}),200).number,c.number,'the same request twice makes one paper');assert.equal((await send(at(a),{...body,request_id:id()})).status,409);assert.equal((await send(at(b),{...body,request_id:key})).status,409);
 assert.equal(ok(await send(at(b),{...body,request_id:id()})).number.slice(-4),'0002');
 db.prepare("UPDATE students SET name='New Name' WHERE id=?").run(a);assert.equal((await get('/api/certificates')).rows.find(r=>r.id===key).details.name,'Zara Khan');
 for(const q of ["UPDATE student_certificates SET details='{}'","DELETE FROM student_certificates","UPDATE student_certificates SET serial=9"])assert.throws(()=>db.exec(q),/constraint failed/);
 for(const who of ['accountant','teacher'])assert.equal((await send(at(a),{...body,request_id:id()},who)).status,403);
 assert.equal((await send('/api/certificates/'+key+'/cancel',{reason:''})).status,400);ok(await send('/api/certificates/'+key+'/cancel',{reason:'Wrong name'}),200);assert.equal((await send('/api/certificates/'+key+'/cancel',{reason:'Again'})).status,409);
 assert.equal(ok(await send(at(a),{...body,request_id:id()})).number.slice(-4),'0003','a cancelled number is not used again');
 assert.equal((await get('/api/certificates','foreign')).rows.length,0);assert.equal((await send('/api/certificates/'+key+'/cancel',{reason:'Not mine'},'foreign')).status,404);assert.equal((await call('teacher','GET','/api/certificates')).status,403);
 assert.match((await get('/api/activity')).rows.map(r=>r.text).join('|'),/Made a character certificate for/);
});
test('a leaving certificate needs the student to have left, and states unpaid fees',async()=>{
 const {db,ok,send,add,get}=await school(),a=await add({name:'Zara Khan',admission_no:'N1',roll:'91',date_of_birth:'2018-04-02',gender:'Female'}),at='/api/students/'+a;
 ok(await send(at+'/challan',{}));const body={kind:'leaving',conduct:'Very good',reason:'Moving to another city',left_on:today};
 assert.equal((await send(at+'/certificate',{...body,request_id:id()})).status,409);assert.throws(()=>db.prepare("INSERT INTO student_certificates(id,school_id,student_id,kind,year,serial,issued_on,details,created_by,created_at) VALUES('x',?,?,'leaving','2027',1,'2027-01-01','{}','admin1','x')").run(S,a),/has not left/);
 ok(await send(at+'/lifecycle',{kind:'withdrawal',reason:'Moving'}),200);
 for(const bad of [{left_on:'2999-01-01'},{left_on:'2020-01-01'},{left_on:'2026-02-31'},{reason:''},{conduct:'Bad'}])assert.equal((await send(at+'/certificate',{...body,...bad,request_id:id()})).status,400);
 const c=ok(await send(at+'/certificate',{...body,request_id:id()}));assert.match(c.number,/^LC-\d{4}-0001$/);assert.equal(c.details.owed,5000);assert.equal(c.details.joined_class,'Grade 1');assert.equal(c.details.class,'Grade 1 A');
 assert.equal((await get(at+'/overview')).certificates.length,1);assert.equal((await get('/api/student-cards?class_id=c1')).some(r=>r.id===a),false,'no card for a student who left');
});
