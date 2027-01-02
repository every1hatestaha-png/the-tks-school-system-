// Account lifecycle. Hosted demonstration accounts never receive usable credentials.
export async function accountsAdminApi({db,u,path,method,readBody,params,fail,uuid,now,credentials=null,preview=false,synthetic=false,idleMs=0}){
 if(!path.startsWith('/api/admin/accounts'))return null;
 if(u.role!=='admin')fail(403,'Only administration can manage access.');
 const s=u.school_id,op=(sql,...args)=>({sql,args}),ok=(data,status=200)=>({status,data});
 const audit=(event,id)=>op('INSERT INTO audit VALUES(?,?,?,?,?,?)',uuid(),s,u.id,event,id,now());
 const protectedAccount=id=>preview&&/^pv-(admin|accountant|teacher|student|parent)$/.test(id);
 const roles=['admin','accountant','teacher','student','parent'],privileged=r=>['admin','accountant'].includes(r);
 const request=(kind,target,b,extra={})=>controlRequestOp({id:uuid(),school:s,kind,target,reason:controlReason(b.reason,fail),actor:u.id,at:now(),...extra});
 const get=async id=>{const a=await db.one('SELECT id,role,email,active FROM users WHERE school_id=? AND id=?',[s,id]);if(!a)fail(404,'Account not found.');if(protectedAccount(a.id))fail(403,'This preview role is protected.');if(a.id===u.id)fail(403,'You cannot change your own login here.');if(await db.one('SELECT 1 FROM school_director WHERE school_id=? AND user_id=?',[s,a.id]))fail(403,'The director account cannot be changed here.');return a};
 if(path==='/api/admin/accounts'&&method==='GET'){
  const q=(params.get('q')||'').trim(),role=params.get('role')||'',raw=params.get('offset')||'0',offset=Number(raw);if(q.length>100||!['','admin','accountant','teacher','parent','student'].includes(role)||!/^\d{1,7}$/.test(raw))fail(400,'Invalid account filter.');
  const match=" WHERE u.school_id=?"+(u.family_login===0?" AND u.role NOT IN('parent','student')":'')+(role?' AND u.role=?':'')+(q?" AND (instr(lower(u.name),lower(?))>0 OR instr(lower(u.email),lower(?))>0 OR instr(lower(COALESCE(st.name,'')),lower(?))>0 OR instr(lower(COALESCE(st.admission_no,'')),lower(?))>0)":''),args=[s,...(role?[role]:[]),...(q?[q,q,q,q]:[])];
  const count=await db.one('SELECT COUNT(*) total,COALESCE(SUM(u.active),0) active FROM users u LEFT JOIN students st ON st.school_id=u.school_id AND st.id=u.student_id'+match,args);
  const rows=await db.all("SELECT u.id,u.name,u.role,u.email,u.active,u.student_id,st.admission_no,st.name AS student_name,(SELECT COUNT(*) FROM user_students l WHERE l.school_id=u.school_id AND l.user_id=u.id) AS children,COALESCE(o.requires_change,0) AS requires_change,EXISTS(SELECT 1 FROM school_director d WHERE d.user_id=u.id) AS is_director,(SELECT COUNT(*) FROM sessions se WHERE se.user_id=u.id AND se.expires_at>?"+(idleMs?" AND EXISTS(SELECT 1 FROM session_activity a WHERE a.token_hash=se.token_hash AND a.last_seen_at>?)":"")+") AS active_sessions FROM users u LEFT JOIN students st ON st.school_id=u.school_id AND st.id=u.student_id LEFT JOIN account_onboarding o ON o.school_id=u.school_id AND o.user_id=u.id"+match+" ORDER BY u.role,u.name,u.id LIMIT 100 OFFSET ?",[Date.now(),...(idleMs?[Date.now()-idleMs]:[]),...args,offset]);
  return ok({preview,total:count.total,active:count.active,offset,page_size:100,accounts:rows.map(x=>({...x,protected:x.id===u.id||!!x.is_director||protectedAccount(x.id)}))});
 }
 if(path==='/api/admin/accounts'&&method==='POST'){
  const b=await readBody(),role=b.role,email=typeof b.email==='string'?b.email.trim().toLowerCase():null,name=typeof b.name==='string'?b.name.trim():null;
  if(!roles.includes(role))fail(400,'Choose a valid role.');if(u.family_login===0&&['student','parent'].includes(role))fail(400,'Student and parent sign-in is turned off for this school.');if(role==='admin'&&u.single_admin&&!u.is_director)fail(409,'This school uses one administrator account.');
  if(!name||name.length>120||!email||email.length>200||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail(400,'A name and valid email are required.');
  if((preview||synthetic)&&!/@(?:preview|demo)\.invalid$/.test(email))fail(400,'Private staging accepts fictional @preview.invalid or @demo.invalid addresses only.');
  if(!preview&&!synthetic&&!realEmail(email))fail(400,'Enter an email address that belongs to this person.');
  const family=['student','parent'].includes(role),children=role==='parent'?await familyChildIds(db,s,b.student_ids??[b.student_id||''],fail):null,studentId=children?children[0]:family?b.student_id:null;
  if(family&&!await db.one('SELECT id FROM students WHERE school_id=? AND id=?',[s,studentId||'']))fail(404,'Select a student from this school.');
  const id=uuid(),temporary=credentials?credentials.generate():null,hash=credentials?await credentials.hash(temporary):'preview-disabled';
  // Administrators and accountants can move or approve money, so a second person must approve them.
  if(privileged(role)){
   if(preview||!credentials)fail(400,'Privileged accounts require the credentialed installation.');
   if(await db.one('SELECT 1 FROM users WHERE email=?',[email]))fail(409,'This email address already has an account.');
   await db.batch([request('account_create',id,b,{subject:{email,name,role},hash}),audit('control.account_create_requested',id)]);
   return ok({id,email,temporary_password:temporary,pending_approval:true},201);
  }
  await db.batch([
   op('INSERT INTO users VALUES(?,?,?,?,?,?,?,1)',id,s,email,name,role,hash,studentId),
   op('INSERT INTO account_onboarding VALUES(?,?,?)',s,id,credentials?1:0),...(children||[]).slice(1).map(x=>op('INSERT INTO user_students VALUES(?,?,?)',s,id,x)),audit('account.created',id)
  ]);return ok({id,email,...(temporary?{temporary_password:temporary}:{preview:true})},201);
 }
 const kids=path.match(/^\/api\/admin\/accounts\/([^/]+)\/children$/);
 if(kids)return ok(await accountChildren({db,school:s,id:kids[1],method,readBody,fail,audit}));
 const m=path.match(/^\/api\/admin\/accounts\/([^/]+)$/);
 if(m&&method==='PATCH'){
  const a=await get(m[1]),b=await readBody();
  if(b.action==='revoke_sessions'){
   if(preview||!credentials)fail(400,'Session revocation requires the credentialed installation.');
   const result=await db.batch([op("DELETE FROM sessions WHERE user_id=? AND expires_at>? AND EXISTS(SELECT 1 FROM users WHERE id=? AND school_id=? AND role<>'admin')",a.id,Date.now(),a.id,s),op('INSERT INTO audit SELECT ?,?,?,?,?,? WHERE changes()>0',uuid(),s,u.id,'account.sessions_revoked_by_admin',a.id,now())]);
   return ok({id:a.id,revoked:result[0].changes});
  }
  if(b.action==='reset'){
   if(preview||!credentials)fail(400,'Password resets are only available in the credentialed installation.');
   const temporary=credentials.generate(),hash=await credentials.hash(temporary);
   if(privileged(a.role)){
    if(!a.active)fail(409,'Enable this account before resetting its password.');
    await db.batch([request('account_reset',a.id,b,{hash}),audit('control.account_reset_requested',a.id)]);
    return ok({id:a.id,email:a.email,temporary_password:temporary,pending_approval:true},201);
   }
   await db.batch([op('UPDATE users SET password_hash=? WHERE school_id=? AND id=?',hash,s,a.id),op('INSERT INTO account_onboarding VALUES(?,?,1) ON CONFLICT(school_id,user_id) DO UPDATE SET requires_change=1',s,a.id),op('DELETE FROM sessions WHERE user_id=?',a.id),op('DELETE FROM mfa_recovery_codes WHERE user_id=?',a.id),op('DELETE FROM mfa_factors WHERE user_id=?',a.id),audit('account.password_reset',a.id)]);
   return ok({id:a.id,email:a.email,temporary_password:temporary});
  }
  if(typeof b.active!=='boolean')fail(400,'Select an account action.');
  const desired=b.active?1:0;
  if(desired&&await db.one("SELECT 1 FROM staff_profiles WHERE school_id=? AND user_id=? AND status='inactive'",[s,a.id]))fail(409,'Restore the linked staff profile before enabling this account.');
  if(a.active===desired)return ok({id:a.id,active:!!desired});
  // Removing an accountant's access is immediate; restoring it, or any administrator change, needs approval.
  if(a.role==='admin'||(a.role==='accountant'&&desired)){
   const kind=desired?'account_enable':'account_disable';await db.batch([request(kind,a.id,b),audit('control.'+kind+'_requested',a.id)]);
   return ok({id:a.id,pending_approval:true},201);
  }
  const result=await db.batch([op("UPDATE users SET active=? WHERE school_id=? AND id=? AND (?=1 OR NOT EXISTS(SELECT 1 FROM school_timetable t WHERE t.school_id=users.school_id AND t.teacher_id=users.id AND t.archived=0))",desired,s,a.id,desired),
   op('DELETE FROM sessions WHERE user_id=? AND EXISTS(SELECT 1 FROM users WHERE school_id=? AND id=? AND active=?)',a.id,s,a.id,desired),
   op('INSERT INTO audit SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM users WHERE school_id=? AND id=? AND active=?)',uuid(),s,u.id,b.active?'account.enabled':'account.disabled',a.id,now(),s,a.id,desired)]);
  if(!result[0].changes)fail(409,'Archive this teacher’s active timetable periods before disabling the account.');
  return ok({id:a.id,active:!!desired});
 }
 fail(404,'Account operation not found.');
}

