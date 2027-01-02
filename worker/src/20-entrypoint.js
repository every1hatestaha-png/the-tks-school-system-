// Authenticated Cloudflare entrypoint. No public demo bootstrap or role selection.
const COOKIE='__Host-tks_session',TTL=8*60*60*1000,IDLE=30*60*1000,TOUCH=60*1000;
const secureCookie=(raw,age=28800)=>COOKIE+'='+raw+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+age;
// A browser that has completed sign-in for an address gets its own attempt allowance, so a stranger
// guessing passwords elsewhere cannot lock that person out. It never replaces the password or code.
const DEVICE='__Host-tks_device';
const deviceTokens=req=>{const v=(req.headers.get('cookie')||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(DEVICE+'='));return v.length===1?v[0].slice(DEVICE.length+1).split('~').filter(x=>/^[a-f0-9]{96}$/.test(x)).slice(0,5):[]};
const deviceSign=async(credentials,mail,id)=>id+await credentials.bucket('device:'+mail+':'+id);
async function knownDevice(req,credentials,mail){for(const t of deviceTokens(req))if(t===await deviceSign(credentials,mail,t.slice(0,32)))return t;return ''}
async function deviceCookie(req,credentials,mail){const known=await knownDevice(req,credentials,mail),mine=known||await deviceSign(credentials,mail,randomHex(16));return DEVICE+'='+[mine,...deviceTokens(req).filter(x=>x!==mine)].slice(0,5).join('~')+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=15552000'}
// Reject ambiguous duplicate cookies instead of selecting one.
const authToken=req=>{const values=(req.headers.get('cookie')||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(COOKIE+'='));return values.length===1?values[0].slice(COOKIE.length+1):''};
const headersSecurity={
 'content-security-policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
 'x-content-type-options':'nosniff','x-frame-options':'DENY','referrer-policy':'no-referrer','permissions-policy':'camera=(), microphone=(), geolocation=(), payment=(), usb=()','cross-origin-opener-policy':'same-origin','cross-origin-resource-policy':'same-origin','strict-transport-security':'max-age=31536000'
};
function secured(r,deadline,requestId){const headers=new Headers(r.headers);headers.set('x-tks-request-id',requestId);if(deadline)headers.set('x-tks-session-deadline',String(deadline));if(r.status===429)headers.set('retry-after','600');for(const [k,v] of Object.entries(headersSecurity))headers.set(k,v);return new Response(r.body,{status:r.status,headers});}
async function rate(db,credentials,req,mail,kind='login',device=''){
 const address=req.headers.get('cf-connecting-ip')||'unknown',nowMs=Date.now(),window=10*60*1000;
 const buckets=await Promise.all((device?[[kind+':device:'+device+':'+mail,10]]:[[kind+':pair:'+address+':'+mail,8],[kind+':account:'+mail,kind==='login'?100:20],[kind+':ip:'+address,100]]).map(async([v,limit])=>[await credentials.bucket(v),limit]));
 const rs=await db.batch(buckets.map(([id])=>stmt(db,'INSERT INTO auth_rate_limits VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET attempts=CASE WHEN window_start<=? THEN 1 ELSE attempts+1 END,window_start=CASE WHEN window_start<=? THEN ? ELSE window_start END RETURNING attempts',[id,nowMs,nowMs-window,nowMs-window,nowMs])));
 if(rs.length!==buckets.length||rs.some(r=>!Number.isSafeInteger(r.results?.[0]?.attempts)||r.results[0].attempts<1))fail(503,'Sign-in protection unavailable. Try again later.');
 if(rs.some((r,i)=>r.results[0].attempts>buckets[i][1]))fail(429,'Too many attempts. Try again in 10 minutes.');
}
async function session(db,req,{touch=true}={}){
 const raw=authToken(req);if(!/^[a-f0-9]{64}$/.test(raw))return null;
 const token=await tokenDigest(raw),t=Date.now();
 const read=()=>one(db,'SELECT u.id,u.school_id,u.email,u.name,u.role,u.student_id,COALESCE(o.requires_change,0) AS must_change_password,EXISTS(SELECT 1 FROM account_activations v WHERE v.user_id=u.id) AS needs_activation_code,EXISTS(SELECT 1 FROM mfa_factors f WHERE f.user_id=u.id AND f.confirmed_at IS NOT NULL) AS mfa_enabled,COALESCE(y.single_admin,0) AS single_admin,COALESCE(y.family_login,1) AS family_login,g.user_id IS NOT NULL AS has_director,COALESCE(g.user_id=u.id,0) AS is_director,s.expires_at,a.last_seen_at FROM sessions s JOIN session_activity a ON a.token_hash=s.token_hash JOIN users u ON u.id=s.user_id LEFT JOIN account_onboarding o ON o.school_id=u.school_id AND o.user_id=u.id JOIN schools sc ON sc.id=u.school_id LEFT JOIN approval_policy y ON y.school_id=u.school_id LEFT JOIN school_director g ON g.school_id=u.school_id WHERE s.token_hash=? AND s.expires_at>? AND a.last_seen_at>? AND u.active=1 AND sc.demo=? AND (u.role NOT IN(\'parent\',\'student\') OR COALESCE(y.family_login,1)=1)',[token,t,t-IDLE,demoFlag()]);
 let user=await read();if(!user)return null;
 // Reject a stale tab before touching the current account's inactivity clock.
 const expected=req.headers.get('x-tks-account');if(expected&&expected!==user.id)fail(401,'The signed-in account changed in another tab. Sign in again.');
 // A parent names the child for each request, so two open tabs cannot mix up two children.
 const child=req.headers.get('x-tks-student');
 if(child&&user.role==='parent'&&child!==user.student_id){if(!await one(db,'SELECT 1 FROM user_students WHERE school_id=? AND user_id=? AND student_id=?',[user.school_id,user.id,child]))fail(403,'This child is not linked to your account.');user.student_id=child}
 if(touch&&user.last_seen_at<=t-TOUCH){
  const update=await run(db,'UPDATE session_activity SET last_seen_at=? WHERE token_hash=? AND last_seen_at>? AND last_seen_at<=? AND EXISTS(SELECT 1 FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.active=1)',[t,token,t-IDLE,t-TOUCH,token,t]);
  if(update.meta?.changes)user.last_seen_at=t;else {const again=await read();user=again&&{...again,student_id:user.student_id}}
 }
 return user;
}
// Recheck the session and role at the actual D1 transaction boundary, not only at request entry.
function guardedBusinessDB(db,u,token){
 return {prepare:db.prepare.bind(db),async batch(stmts){
  const guard=stmt(db,'INSERT INTO auth_write_checks VALUES(?,?,?,?,?)',[token,u.id,u.school_id,u.role,u.student_id??null]);
  const idleGuard=stmt(db,'INSERT INTO session_idle_checks VALUES(?)',[token]);
  return (await db.batch([guard,idleGuard,...stmts])).slice(2);
 }};
}
// The Worker, its database and its secret must belong together. A changed secret would make every password useless.
async function deploymentMatches(db,env){const d=await one(db,'SELECT mode,secret_check FROM deployment_mode');return d?.mode===(productionMode?'production':'staging')&&(!d.secret_check||d.secret_check===await credentialProvider(env.AUTH_PEPPER).bucket('deployment-secret'))}
async function handle(req,env,context){
 const url=new URL(req.url),p=url.pathname,m=req.method,db=env.DB;
 if((m==='GET'||m==='HEAD')&&ASSETS[p])return new Response(m==='HEAD'?null:ASSETS[p].base64?Uint8Array.from(atob(ASSETS[p].base64),c=>c.charCodeAt(0)):p==='/'&&productionMode?ASSETS[p].text.replace('<html lang="en">','<html lang="en" data-mode="production">'):ASSETS[p].text,{headers:{'content-type':ASSETS[p].type,'cache-control':p==='/'||p==='/sw.js'?'no-store':ASSETS[p].version&&url.search==='?v='+ASSETS[p].version?'public, max-age=31536000, immutable':'no-cache'}});
 if(p==='/health'&&m==='GET'){let ok=false;try{ok=await operationsSchemaCheck({one:(sql,args)=>one(db,sql,args)})&&typeof env.AUTH_PEPPER==='string'&&env.AUTH_PEPPER.length>=64&&await deploymentMatches(db,env)}catch{}return json(ok?200:503,{ok,environment:modeName(),release:operationsRelease});}
 if(!p.startsWith('/api/'))fail(404,'Not found.');
 if(!['GET','POST','PATCH','PUT','DELETE'].includes(m))fail(405,'Unsupported method.');
 if(m!=='GET'&&(req.headers.get('origin')!==url.origin||(req.headers.has('sec-fetch-site')&&req.headers.get('sec-fetch-site')!=='same-origin')))fail(403,'Cross-origin request rejected.');
 const credentials=credentialProvider(env.AUTH_PEPPER);
 if(p==='/api/setup')return setupApi({db,env,method:m,req,credentials});
 if(p==='/api/login'&&m==='POST'){
  const b=await body(req),email=typeof b.email==='string'?b.email.trim().toLowerCase():'',pw=b.password;
  if(!email||email.length>254||typeof pw!=='string'||pw.length<1||pw.length>128)fail(400,'Enter valid credentials.');
  const device=await knownDevice(req,credentials,email);await rate(db,credentials,req,email,'login',device);
  const u=await one(db,'SELECT u.id,u.school_id,u.password_hash,u.active,(u.role IN(\'parent\',\'student\') AND EXISTS(SELECT 1 FROM approval_policy y WHERE y.school_id=u.school_id AND y.family_login=0)) AS closed,EXISTS(SELECT 1 FROM mfa_factors f WHERE f.user_id=u.id AND f.confirmed_at IS NOT NULL) AS mfa FROM users u JOIN schools sc ON sc.id=u.school_id WHERE u.email=? AND sc.demo=?',[email,demoFlag()]);
  const valid=await credentials.verify(pw,u?.password_hash);
  if(!valid||!u?.active)fail(401,'Invalid email or password.');
  if(u.closed)fail(403,'Student and parent sign-in is not available. Please contact the school office.');
  if(u.mfa){
   if(b.code==null||b.code==='')return json(401,{error:'Enter the 6-digit code from your authenticator app, or a recovery code.',mfa_required:true});
   await rate(db,credentials,req,u.id,'mfa',device||'any');
   if(!await mfaConsume(db,credentials,u.id,b.code))return json(401,{error:'That code is not correct or was already used. Wait for the next code.',mfa_required:true});
  }
  const raw=randomHex(32),digest=await tokenDigest(raw),t=Date.now(),prior=authToken(req),oldToken=/^[a-f0-9]{64}$/.test(prior)?await tokenDigest(prior):'';
  // Issue fresh session and retire only the browser's previous token atomically.
  // Other independent sessions remain active; no token or address in the audit.
  const rs=await db.batch([
   stmt(db,'DELETE FROM sessions WHERE user_id IN(SELECT u.id FROM users u JOIN schools s ON s.id=u.school_id WHERE s.demo=?) AND (expires_at<=? OR token_hash IN(SELECT token_hash FROM session_activity WHERE last_seen_at<=?))',[demoFlag(),t,t-IDLE]),
   stmt(db,'INSERT INTO sessions SELECT ?,id,? FROM users WHERE id=? AND school_id=? AND active=1 AND password_hash=? AND EXISTS(SELECT 1 FROM schools WHERE id=users.school_id AND demo=?)',[digest,t+TTL,u.id,u.school_id,u.password_hash,demoFlag()]),
   stmt(db,'DELETE FROM sessions WHERE token_hash=? AND token_hash<>? AND EXISTS(SELECT 1 FROM sessions WHERE token_hash=? AND user_id=?)',[oldToken,digest,digest,u.id]),
   stmt(db,'INSERT INTO audit SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM sessions WHERE token_hash=? AND user_id=?)',[uuid(),u.school_id,u.id,'account.signed_in',u.id,now(),digest,u.id])
  ]);
  if(!rs[1].meta?.changes)fail(401,'Invalid email or password.');
  const response=json(200,{ok:true},{'set-cookie':secureCookie(raw)});response.headers.append('set-cookie',await deviceCookie(req,credentials,email));return response;
 }
 const current=await session(db,req,{touch:p!=='/api/account/session-status'});if(!current)fail(401,'Your session expired or was revoked. Sign in to continue.');
 const {expires_at,last_seen_at,...u}=current;u.must_setup_mfa=mfaRequired(u.role)&&!u.mfa_enabled;context.deadline=Math.min(expires_at,last_seen_at+IDLE);
 if(p==='/api/account/session-status'&&m==='GET')return json(200,{ok:true,account_id:u.id,expires_at:new Date(Math.min(expires_at,last_seen_at+IDLE)).toISOString(),idle_timeout_minutes:IDLE/60000});
 if(p==='/api/account/session-status')fail(405,'Unsupported method.');
 if(p==='/api/me'&&m==='GET')return json(200,{user:u,...(u.role==='parent'?{children:await all(db,'SELECT s.id,s.name,s.status,c.grade,c.section FROM user_students l JOIN students s ON s.school_id=l.school_id AND s.id=l.student_id JOIN classes c ON c.school_id=s.school_id AND c.id=s.class_id WHERE l.school_id=? AND l.user_id=? ORDER BY (s.id=(SELECT student_id FROM users WHERE id=l.user_id)) DESC,s.name,s.id',[u.school_id,u.id])}:{}),school:await one(db,'SELECT id,name,campus,session,demo FROM schools WHERE id=?',[u.school_id])});
 if(p==='/api/logout'&&m==='POST'){await db.batch([stmt(db,'DELETE FROM sessions WHERE token_hash=? AND user_id=?',[await tokenDigest(authToken(req)),u.id]),stmt(db,'INSERT INTO audit SELECT ?,?,?,?,?,? WHERE changes()>0',[uuid(),u.school_id,u.id,'account.signed_out',u.id,now()])]);return json(200,{ok:true},{'set-cookie':secureCookie('',0)});}
 if(p==='/api/account/change-password'&&m==='POST'){
  const b=await body(req),old=b.current_password,newPw=b.new_password;
  if(typeof old!=='string'||old.length>128||typeof newPw!=='string'||newPw.length<16||newPw.length>128||newPw===old)fail(400,'Choose a different password of 16–128 characters.');
  await rate(db,credentials,req,u.email,'rotation');
  const record=await one(db,'SELECT password_hash FROM users WHERE school_id=? AND id=? AND active=1',[u.school_id,u.id]);
  if(!await credentials.verify(old,record?.password_hash))fail(403,'Current password is incorrect.');
  if(u.needs_activation_code){const v=await one(db,'SELECT code_hash FROM account_activations WHERE user_id=?',[u.id]);if(!v||v.code_hash!==await credentials.bucket('activation:'+u.id+':'+mfaNormalize(b.activation_code)))fail(403,'The activation code is incorrect. Ask the person who approved this account.')}
  const hashed=await credentials.hash(newPw),token=await tokenDigest(authToken(req)),raw=randomHex(32),newToken=await tokenDigest(raw),changedAt=Date.now();
  const rs=await db.batch([
   stmt(db,'UPDATE users SET password_hash=? WHERE school_id=? AND id=? AND active=1 AND password_hash=? AND EXISTS(SELECT 1 FROM sessions WHERE user_id=? AND token_hash=? AND expires_at>? AND EXISTS(SELECT 1 FROM session_activity a WHERE a.token_hash=sessions.token_hash AND a.last_seen_at>?))',[hashed,u.school_id,u.id,record.password_hash,u.id,token,changedAt,changedAt-IDLE]),
   stmt(db,'INSERT INTO account_onboarding SELECT ?,?,0 WHERE EXISTS(SELECT 1 FROM users WHERE id=? AND password_hash=?) ON CONFLICT(school_id,user_id) DO UPDATE SET requires_change=0',[u.school_id,u.id,u.id,hashed]),
   stmt(db,'DELETE FROM account_activations WHERE user_id=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND password_hash=?)',[u.id,u.id,hashed]),
   stmt(db,'DELETE FROM sessions WHERE user_id=? AND EXISTS(SELECT 1 FROM users WHERE school_id=? AND id=? AND password_hash=?)',[u.id,u.school_id,u.id,hashed]),
   stmt(db,'INSERT INTO sessions SELECT ?,id,? FROM users WHERE school_id=? AND id=? AND active=1 AND password_hash=?',[newToken,changedAt+TTL,u.school_id,u.id,hashed]),
   stmt(db,'INSERT INTO audit SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM users WHERE id=? AND password_hash=?)',[uuid(),u.school_id,u.id,'account.password_changed',u.id,now(),u.id,hashed])
  ]);
  if(!rs[0].meta?.changes||!rs[4].meta?.changes)fail(409,'Account changed. Sign in again.');context.deadline=changedAt+IDLE;return json(200,{ok:true},{'set-cookie':secureCookie(raw)});
 }
 if(u.must_change_password)fail(403,'Change your temporary password before continuing.');
 if(p.startsWith('/api/account/mfa/'))return json(200,await mfaApi({db,u,path:p,method:m,readBody:()=>body(req),token:await tokenDigest(authToken(req)),credentials,rateCheck:()=>rate(db,credentials,req,u.id,'mfa-setup')}));
 if(u.must_setup_mfa)fail(403,'Set up two-step sign-in before continuing.');
 if(p.startsWith('/api/account/')){const security=await accountSecurityApi({db:{one:(sql,args)=>one(db,sql,args),batch:async ops=>(await guardedBusinessDB(db,u,await tokenDigest(authToken(req))).batch(ops.map(x=>stmt(db,x.sql,x.args)))).map(x=>({changes:x.meta?.changes||0}))},u,path:p,method:m,readBody:()=>body(req),fail,uuid,now,token:await tokenDigest(authToken(req)),credentials,idleMs:IDLE,rateCheck:()=>rate(db,credentials,req,u.email,'session-revoke')});
 if(security)return json(security.status,security.data);}
 const business=async r=>d1BusinessApi({req:r,db:r.method==='GET'?db:guardedBusinessDB(db,u,await tokenDigest(authToken(req))),u,credentials,synthetic:!productionMode,strictFinance:true,idleMs:IDLE});
 return soleAdmin(u)&&m!=='GET'?administratorDecides({req,db,u,business,guarded:async ops=>guardedBusinessDB(db,u,await tokenDigest(authToken(req))).batch(ops)}):business(req);
}
export default {async fetch(req,env){
 useMode(env);
 const requestId=crypto.randomUUID(),started=Date.now(),context={};
 const path=new URL(req.url).pathname,group=path==='/health'?'health':ASSETS[path]?'asset':(['institution','account','admin','finance','students','classes','attendance','hr','communications','inventory','management','exams'].includes(path.split('/')[2])&&path.startsWith('/api/')?path.split('/')[2]:'other');
 const respond=(r,deadline)=>{if(r.status>=500||r.status===429)operationsSafeEvent('request_failure',{request_id:requestId,route_group:group,method:['GET','POST','PATCH','PUT','DELETE','HEAD'].includes(req.method)?req.method:'OTHER',status:r.status,duration_ms:Math.max(0,Date.now()-started)},r.status>=500?'error':'warn');return secured(r,deadline,requestId)};
 try{return respond(await handle(req,env,context),context.deadline);}
 catch(e){if(e instanceof Bad)return respond(json(e.status,{error:e.message}));if(/write session or authorization changed/i.test(e.message))return respond(json(401,{error:'Your session or authorization changed. Sign in again.'}));if(/control request already pending/i.test(e.message))return respond(json(409,{error:'A change to this record is already waiting for approval.'}));if(/control request is (stale|not valid)/i.test(e.message))return respond(json(409,{error:'The record changed or the value is no longer allowed. Reject or withdraw this request and submit a new one.'}));if(/control request is already decided/i.test(e.message))return respond(json(409,{error:'This request already has a final decision.'}));if(/this school has one administrator/i.test(e.message))return respond(json(409,{error:'This school uses one administrator account.'}));if(/director account is protected/i.test(e.message))return respond(json(409,{error:'The director account cannot be changed here.'}));if(/director must decide/i.test(e.message))return respond(json(403,{error:'Only the director can approve this.'}));if(/salary already on a list|salary list is closed/i.test(e.message))return respond(json(409,{error:'Someone on this list already has a salary for this month. Reload the page.'}));if(/needs one active administrator/i.test(e.message))return respond(json(409,{error:'The school needs one active administrator.'}));if(/second person|activation code required/i.test(e.message))return respond(json(409,{error:'A second authorized person must approve this change.'}));const academic=/** @type {[RegExp,string][]} */([[/batch plan is stale/i,'School records changed during review. Nothing was applied. Validate the plan again.'],[/academic request is already decided/i,'This request already has a final decision. Refresh the list.'],[/academic request is already pending/i,'A change to this record is already waiting for approval.'],[/academic record changed/i,'The record changed since this was requested. Reload it and send a new request.'],[/reviewer entered these marks/i,'You entered marks in this exam, so a different administrator must approve it.'],[/academic request needs a second person|result needs a second person/i,'A different administrator must review this.'],[/academic request is not allowed/i,'This change is not allowed for the record or your access.'],[/result is waiting for review/i,'This result is waiting for review. Withdraw it to change marks.'],[/attendance date is locked/i,'This attendance date is locked. Send the change for approval.'],[/incomplete assessment/i,'The class list changed and some marks are missing. Return the result so they can be completed.']]).find(([p])=>p.test(e.message));if(academic)return respond(json(409,{error:academic[1]}));if(/challan does not equal its fee lines/i.test(e.message))return respond(json(409,{error:'Fee plans changed while challans were being created. Nothing was saved. Try again.'}));if(/early payment refund/i.test(e.message))return respond(json(409,{error:'This fee was paid before its month. Reverse the full receipt, or refund after the month starts.'}));if(/class fee has never been approved/i.test(e.message))return respond(json(409,{error:'A section with enrolled students has no approved tuition yet. Approve its fee under Approvals, then generate challans.'}));if(/source ledger integrity mismatch/i.test(e.message))return respond(json(409,{error:'Source ledger integrity mismatch. Review reconciliation before closing.'}));if(/financial period is closed/i.test(e.message))return respond(json(409,{error:'This financial period is closed. Post a correction in an open period.'}));if(/payment exceeds historical balance/i.test(e.message))return respond(json(409,{error:'Payment would exceed the invoice balance at an earlier date. Review the receipt and reversal chronology.'}));if(/independent finance approval required|independent active administrator required/i.test(e.message))return respond(json(409,{error:'An independent active administrator must approve the request.'}));if(/bank reconciliation is locked/i.test(e.message))return respond(json(409,{error:'This bank statement has been finalized. Post corrections in an open period.'}));if(/bank statement is not fully reconciled|invalid or duplicate bank match/i.test(e.message))return respond(json(409,{error:'Bank match or reconciliation is incomplete, already used, or not eligible.'}));if(/open financial exceptions or pending approvals/i.test(e.message))return respond(json(409,{error:'Resolve pending approvals and financial exceptions before closing.'}));if(/payable balance or chronology invalid|advance balance or chronology invalid|refund exceeds unrefunded|advance application exceeds historical|receipt already partially refunded/i.test(e.message))return respond(json(409,{error:'This action exceeds the available balance, conflicts with prior records or has an invalid chronology. Reload the records before trying again.'}));if(/invalid deferred bank event/i.test(e.message))return respond(json(409,{error:'Bank event is not eligible to carry forward or has already been matched.'}));if(/disable linked account before archiving|restore linked employment before enabling/i.test(e.message))return respond(json(409,{error:'Disable linked access before archiving employment; restore the profile before enabling access.'}));if(/staff identity has historical HR or payroll records/i.test(e.message))return respond(json(409,{error:'Staff identifier, joining date or account cannot change after HR or payroll activity.'}));if(/staff has current attendance or unresolved leave/i.test(e.message))return respond(json(409,{error:'Resolve outstanding leave and archive on a day without recorded attendance.'}));if(/attendance conflicts|leave overlaps|attendance changed|independent leave review|leave cannot be cancelled|staff attendance is outside/i.test(e.message))return respond(json(409,{error:'HR records conflict or eligibility changed. Refresh the register and review the dates.'}));if(/communication source|duplicate source notification|source changed, duplicate alert|communication decision|invalid communication recipient|notice is not available|notice cannot be acknowledged|case closed or access changed|case close is not authorized/i.test(e.message))return respond(json(409,{error:'The communication source, recipient access or request state changed. Refresh and review before trying again.'}));if(/inventory request is stale|inventory code already pending|inventory decision requires independent/i.test(e.message))return respond(json(409,{error:'Inventory request is invalid, stale or exceeds available stock or invoice value. Refresh and review the item before retrying.'}));if(/UNIQUE constraint|constraint failed/i.test(e.message))return respond(json(409,{error:'Record conflicts with an existing record.'}));return respond(json(500,{error:'Request failed. Review records before retrying a change, or contact support with reference '+requestId,reference:requestId}));}
},
 async scheduled(controller,env){
  useMode(env);
  try{
   const db=env.DB,adapter={one:(sql,args)=>one(db,sql,args),all:(sql,args)=>all(db,sql,args),batch:async ops=>(await db.batch(ops.map(x=>stmt(db,x.sql,x.args)))).map(x=>({changes:x.meta?.changes||0}))};
   await operationsSweep(adapter,{cron:controller.cron,scheduledTime:controller.scheduledTime,secretOK:typeof env.AUTH_PEPPER==='string'&&env.AUTH_PEPPER.length>=64});
  }catch{operationsSafeEvent('operations_sweep_failed',{kind:controller.cron===operationsFinanceCron?'finance':controller.cron===operationsHealthCron?'service':'unknown'},'error');throw Error('Operational check failed');}
 }
};
