// Credentialed installations only. Never reveal session digests or other users' session metadata.
export async function accountSecurityApi({db,u,path,method,readBody,fail,uuid,now,token,credentials,minPassword=16,idleMs=0,rateCheck=async()=>{}}){
 if(!['/api/account/security','/api/account/revoke-other-sessions'].includes(path))return null;
 const t=Date.now(),scope=[u.id,token,t],idleClause=idleMs?' AND EXISTS(SELECT 1 FROM session_activity ia WHERE ia.token_hash=a.token_hash AND ia.last_seen_at>?)':'',ok=data=>({status:200,data});
 if(path==='/api/account/security'&&method==='GET'){
  const r=await db.one(`SELECT s.expires_at,(SELECT COUNT(*) FROM sessions a WHERE a.user_id=s.user_id AND a.token_hash<>s.token_hash AND a.expires_at>?${idleClause}) AS other_sessions,
    EXISTS(SELECT 1 FROM mfa_factors f WHERE f.user_id=a.id AND f.confirmed_at IS NOT NULL) AS mfa,(SELECT COUNT(*) FROM mfa_recovery_codes c WHERE c.user_id=a.id) AS recovery_left
    FROM sessions s JOIN users a ON a.id=s.user_id WHERE s.user_id=? AND s.token_hash=? AND s.expires_at>? AND a.school_id=? AND a.active=1`,[t,...(idleMs?[t-idleMs]:[]),...scope,u.school_id]);
  if(!r)fail(401,'Sign in to continue.');
  return ok({authentication:r.mfa?'password_and_code':'password',mfa_enabled:!!r.mfa,mfa_enforced:mfaRequired(u.role),recovery_codes_left:r.recovery_left,session_expires_at:new Date(r.expires_at).toISOString(),other_sessions:r.other_sessions,password_min_length:minPassword,...(idleMs?{idle_timeout_minutes:idleMs/60000}:{})});
 }
 if(path==='/api/account/revoke-other-sessions'&&method==='POST'){
  const b=await readBody();
  if(typeof b.current_password!=='string'||!b.current_password||b.current_password.length>128)fail(400,'Enter your current password.');
  await rateCheck();
  const record=await db.one('SELECT password_hash FROM users WHERE id=? AND school_id=? AND active=1',[u.id,u.school_id]);
  if(!await credentials.verify(b.current_password,record?.password_hash))fail(403,'Current password is incorrect.');
  const checkedAt=Date.now();
  const rs=await db.batch([
   {sql:`DELETE FROM sessions WHERE user_id=? AND token_hash<>? AND expires_at>? AND EXISTS(SELECT 1 FROM users a WHERE a.id=? AND a.school_id=? AND a.active=1 AND a.password_hash=?) AND EXISTS(SELECT 1 FROM sessions current WHERE current.user_id=? AND current.token_hash=? AND current.expires_at>?${idleMs?' AND EXISTS(SELECT 1 FROM session_activity ia WHERE ia.token_hash=current.token_hash AND ia.last_seen_at>?)':''})`,args:[u.id,token,checkedAt,u.id,u.school_id,record.password_hash,u.id,token,checkedAt,...(idleMs?[checkedAt-idleMs]:[])]},
   {sql:'INSERT INTO audit SELECT ?,?,?,?,?,? WHERE changes()>0',args:[uuid(),u.school_id,u.id,'account.other_sessions_revoked',u.id,now()]}
  ]);
  return ok({revoked:rs[0].changes});
 }
 fail(405,'Unsupported account security method.');
}

