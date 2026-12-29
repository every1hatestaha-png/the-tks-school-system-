// Single-statement, tenant-scoped access posture; no names, user IDs, network
// addresses, digests, raw credentials, or session identifiers in the response.
async function institutionSecurityPosture(db,school,idleMs,at=Date.now()){
 const cutoff=new Date(at-86400000).toISOString();
 const rows=await db.all(`WITH scoped AS (
  SELECT u.id,u.role,u.active,COALESCE(o.requires_change,0) AS onboarding,EXISTS(SELECT 1 FROM mfa_factors f WHERE f.user_id=u.id AND f.confirmed_at IS NOT NULL) AS mfa
  FROM users u LEFT JOIN account_onboarding o ON o.school_id=u.school_id AND o.user_id=u.id WHERE u.school_id=?
 ), access AS (
  SELECT u.role,COUNT(*) accounts,SUM(u.active=1) active,SUM(u.active=1 AND u.onboarding=1) temporary,SUM(u.active=1 AND u.mfa=1) mfa
  FROM scoped u GROUP BY u.role
 ), live AS (
  SELECT u.role,COUNT(*) sessions,COUNT(DISTINCT u.id) signed_in
  FROM scoped u JOIN sessions s ON s.user_id=u.id LEFT JOIN session_activity a ON a.token_hash=s.token_hash
  WHERE u.active=1 AND s.expires_at>? AND (?=0 OR a.last_seen_at>?) GROUP BY u.role
 ), expired AS (
  SELECT COUNT(*) n FROM sessions s JOIN scoped u ON s.user_id=u.id LEFT JOIN session_activity a ON a.token_hash=s.token_hash
  WHERE u.active=0 OR s.expires_at<=? OR (?<>0 AND (a.last_seen_at IS NULL OR a.last_seen_at<=?))
 ), events AS (
  SELECT event,COUNT(*) n FROM audit WHERE school_id=? AND created_at>=? AND event IN('account.signed_in','account.signed_out','account.password_changed','account.other_sessions_revoked') GROUP BY event
 ) SELECT 'role' kind,json_object('role',access.role,'accounts',accounts,'active',active,'temporary',temporary,'mfa',mfa,'sessions',COALESCE(live.sessions,0),'signed_in',COALESCE(live.signed_in,0)) payload FROM access LEFT JOIN live ON live.role=access.role
 UNION ALL SELECT 'stale',json_object('n',n) FROM expired
 UNION ALL SELECT 'event',json_object('event',event,'n',n) FROM events`,[school,at,idleMs,at-idleMs,at,idleMs,at-idleMs,school,cutoff]);
 const roles=rows.filter(r=>r.kind==='role').map(r=>JSON.parse(r.payload)),events=rows.filter(r=>r.kind==='event').map(r=>JSON.parse(r.payload));
 const admin=roles.find(r=>r.role==='admin'),readyAdmins=(admin?.active||0)-(admin?.temporary||0);
 return {as_of:new Date(at).toISOString(),authentication:'password_and_code_for_privileged_roles',mfa_enforced:true,launch_authorized:false,idle_timeout_minutes:idleMs?Math.round(idleMs/60000):null,roles:['admin','accountant','teacher','student','parent'].map(role=>roles.find(r=>r.role===role)||{role,accounts:0,active:0,temporary:0,sessions:0,signed_in:0}),ready_admins:readyAdmins,independent_review_available:readyAdmins>=2,stale_session_records:JSON.parse(rows.find(r=>r.kind==='stale').payload).n,events_24h:['account.signed_in','account.signed_out','account.password_changed','account.other_sessions_revoked'].map(event=>({event,count:events.find(r=>r.event===event)?.n||0})),event_coverage:'Successful recorded events only; not a failed-attempt or compromise detector.'};
}
