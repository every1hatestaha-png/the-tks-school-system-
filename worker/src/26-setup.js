// First use of a production database: creates the school, its director and its administrator, once.
// It needs SETUP_CODE, a Worker secret, and stops working as soon as a school exists.
const setupOpen=async(db,env)=>productionMode&&typeof env.SETUP_CODE==='string'&&env.SETUP_CODE.length>=24&&!await one(db,'SELECT 1 FROM schools LIMIT 1')&&(await one(db,'SELECT mode FROM deployment_mode'))?.mode==='production';
async function setupApi({db,env,method,req,credentials}){
 if(method==='GET')return json(200,{needed:await setupOpen(db,env)});
 if(method!=='POST')fail(405,'Unsupported method.');
 if(!await setupOpen(db,env))fail(404,'Setup is not available.');
 await rate(db,credentials,req,'setup','setup');
 const b=await body(req),text=(v,label,max)=>{if(typeof v!=='string'||!v.trim()||v.trim().length>max)fail(400,label+' is required, up to '+max+' characters.');return v.trim()};
 if(typeof b.code!=='string'||await credentials.bucket('setup:'+b.code.trim())!==await credentials.bucket('setup:'+env.SETUP_CODE))fail(403,'The setup code is not correct.');
 const name=text(b.name,'School name',120),campus=text(b.campus,'Campus',120),session=text(b.session,'Academic session',9).replace(/[-—]/,'–'),years=session.match(/^(\d{4})–(\d{2})$/);
 if(!years||(Number(years[1])+1)%100!==Number(years[2]))fail(400,'Write the academic session like 2026-27.');
 if(!Array.isArray(b.admins)||b.admins.length!==2)fail(400,'Enter the director and the administrator.');
 const admins=[];for(const [i,a] of b.admins.entries()){const email=text(a?.email,(i?'Administrator':'Director')+' email',200).toLowerCase();if(!realEmail(email))fail(400,'Enter a real email address for each person.');if(admins.some(x=>x.email===email))fail(400,'The director and the administrator need different email addresses.');const temporary=credentials.generate();admins.push({id:uuid(),name:text(a?.name,(i?'Administrator':'Director')+' name',120),email,temporary,hash:await credentials.hash(temporary)})}
 const school=uuid(),at=now();
 try{await db.batch([
  stmt(db,'INSERT INTO schools SELECT ?,?,?,?,0 WHERE NOT EXISTS(SELECT 1 FROM schools)',[school,name,campus,session]),
  ...admins.flatMap(a=>[stmt(db,"INSERT INTO users VALUES(?,?,?,?,'admin',?,NULL,1)",[a.id,school,a.email,a.name,a.hash]),stmt(db,'INSERT INTO account_onboarding VALUES(?,?,1)',[school,a.id]),stmt(db,'INSERT INTO audit VALUES(?,?,?,?,?,?)',[uuid(),school,a.id,'account.created_at_setup',a.id,at])]),
  stmt(db,'INSERT INTO approval_policy VALUES(?,1,0)',[school]),stmt(db,'INSERT INTO school_director VALUES(?,?)',[school,admins[0].id]),stmt(db,'INSERT INTO finance_control_policy VALUES(?)',[school]),stmt(db,'INSERT INTO access_control_policy VALUES(?)',[school]),
  stmt(db,'UPDATE deployment_mode SET secret_check=? WHERE id=1',[await credentials.bucket('deployment-secret')])
 ])}catch(e){if(await one(db,'SELECT 1 FROM schools LIMIT 1'))fail(409,'This school has already been set up.');throw e}
 return json(201,{school:name,administrators:admins.map(a=>({name:a.name,email:a.email,temporary_password:a.temporary}))});
}
// Real people need addresses that can exist; staging accepts only addresses that cannot.
const realEmail=v=>v.length<=200&&/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v)&&!/\.(invalid|test|example|localhost)$/i.test(v)&&!/@example\.(com|org|net)$/i.test(v);
