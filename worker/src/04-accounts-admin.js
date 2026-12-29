// Account lifecycle. Hosted demonstration accounts never receive usable credentials.
export async function accountsAdminApi({db,u,path,method,readBody,fail,uuid,now,credentials=null,preview=false,synthetic=false,idleMs=0}){
 if(!path.startsWith('/api/admin/accounts'))return null;
 if(u.role!=='admin')fail(403,'Only administration can manage access.');
 const s=u.school_id,op=(sql,...args)=>({sql,args}),ok=(data,status=200)=>({status,data});
 const audit=(event,id)=>op('INSERT INTO audit VALUES(?,?,?,?,?,?)',uuid(),s,u.id,event,id,now());
 const protectedAccount=id=>preview&&/^pv-(admin|accountant|teacher|student|parent)$/.test(id);
 const safeRoles=['teacher','accountant','student','parent'];
 const get=async id=>{const a=await db.one('SELECT id,role,email,active FROM users WHERE school_id=? AND id=?',[s,id]);if(!a)fail(404,'Account not found.');if(a.role==='admin'||protectedAccount(a.id))fail(403,'This administrator or preview role is protected.');return a};
 if(path==='/api/admin/accounts'&&method==='GET'){
  const rows=await db.all("SELECT u.id,u.name,u.role,u.email,u.active,u.student_id,st.admission_no,st.name AS student_name,COALESCE(o.requires_change,0) AS requires_change,(SELECT COUNT(*) FROM sessions se WHERE se.user_id=u.id AND se.expires_at>?"+(idleMs?" AND EXISTS(SELECT 1 FROM session_activity a WHERE a.token_hash=se.token_hash AND a.last_seen_at>?)":"")+") AS active_sessions FROM users u LEFT JOIN students st ON st.school_id=u.school_id AND st.id=u.student_id LEFT JOIN account_onboarding o ON o.school_id=u.school_id AND o.user_id=u.id WHERE u.school_id=? ORDER BY u.role,u.name",[Date.now(),...(idleMs?[Date.now()-idleMs]:[]),s]);
  return ok({preview,accounts:rows.map(x=>({...x,protected:x.role==='admin'||protectedAccount(x.id)}))});
 }
 if(path==='/api/admin/accounts'&&method==='POST'){
  const b=await readBody(),role=b.role,email=typeof b.email==='string'?b.email.trim().toLowerCase():null,name=typeof b.name==='string'?b.name.trim():null;
  if(!safeRoles.includes(role))fail(400,'Choose a non-administrator role.');
  if(!name||name.length>120||!email||email.length>200||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail(400,'A name and valid email are required.');
  if((preview||synthetic)&&!/@(?:preview|demo)\.invalid$/.test(email))fail(400,'Private staging accepts fictional @preview.invalid or @demo.invalid addresses only.');
  const family=['student','parent'].includes(role),studentId=family?b.student_id:null;
  if(family&&!await db.one('SELECT id FROM students WHERE school_id=? AND id=?',[s,studentId||'']))fail(404,'Select a student from this school.');
  const id=uuid(),temporary=credentials?credentials.generate():null,hash=credentials?await credentials.hash(temporary):'preview-disabled';
  await db.batch([
   op('INSERT INTO users VALUES(?,?,?,?,?,?,?,1)',id,s,email,name,role,hash,studentId),
   op('INSERT INTO account_onboarding VALUES(?,?,?)',s,id,credentials?1:0),audit('account.created',id)
  ]);return ok({id,email,...(temporary?{temporary_password:temporary}:{preview:true})},201);
 }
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
   await db.batch([op('UPDATE users SET password_hash=? WHERE school_id=? AND id=?',hash,s,a.id),op('INSERT INTO account_onboarding VALUES(?,?,1) ON CONFLICT(school_id,user_id) DO UPDATE SET requires_change=1',s,a.id),op('DELETE FROM sessions WHERE user_id=?',a.id),audit('account.password_reset',a.id)]);
   return ok({id:a.id,email:a.email,temporary_password:temporary});
  }
  if(typeof b.active!=='boolean')fail(400,'Select an account action.');
  const desired=b.active?1:0;
  if(desired&&await db.one("SELECT 1 FROM staff_profiles WHERE school_id=? AND user_id=? AND status='inactive'",[s,a.id]))fail(409,'Restore the linked staff profile before enabling this account.');
  if(a.active===desired)return ok({id:a.id,active:!!desired});
  const result=await db.batch([op("UPDATE users SET active=? WHERE school_id=? AND id=? AND (?=1 OR NOT EXISTS(SELECT 1 FROM school_timetable t WHERE t.school_id=users.school_id AND t.teacher_id=users.id AND t.archived=0))",desired,s,a.id,desired),
   op('DELETE FROM sessions WHERE user_id=? AND EXISTS(SELECT 1 FROM users WHERE school_id=? AND id=? AND active=?)',a.id,s,a.id,desired),
   op('INSERT INTO audit SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM users WHERE school_id=? AND id=? AND active=?)',uuid(),s,u.id,b.active?'account.enabled':'account.disabled',a.id,now(),s,a.id,desired)]);
  if(!result[0].changes)fail(409,'Archive this teacher’s active timetable periods before disabling the account.');
  return ok({id:a.id,active:!!desired});
 }
 fail(404,'Account operation not found.');
}

