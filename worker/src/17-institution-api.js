export async function institutionApi({db,u,path,method,params,readBody,fail,uuid,now,preview=false,idleMs=0}){
 if(!path.startsWith('/api/institution/'))return null;
 if(preview)fail(403,'Institution configuration requires authenticated staging.');
 const s=u.school_id,ok=(data,status=200)=>({status,data}),op=(sql,...args)=>({sql,args}),audit=(event,id)=>op('INSERT INTO audit VALUES(?,?,?,?,?,?)',uuid(),s,u.id,event,id,now());
 if(path==='/api/institution/effective'&&method==='GET'){
  if(!['admin','accountant','teacher'].includes(u.role))fail(403,'Institution settings are unavailable for your role.');
  const school=await db.one('SELECT session FROM schools WHERE id=?',[s]);
  const r=await db.one("SELECT revision,payload FROM institution_config_status WHERE school_id=? AND school_session=? AND status='approved' ORDER BY revision DESC LIMIT 1",[s,school.session]);
  const p=r?JSON.parse(r.payload):institutionEmpty(),out={academic_session:school.session,approved_revision:r?.revision??null};
  if(u.role==='admin'||u.role==='accountant')out.fee_due_day=p.fee_due_day;
  if(u.role==='admin'||u.role==='teacher')Object.assign(out,{term_start:p.term_start,term_end:p.term_end,working_days:p.working_days,closures:p.closures,grading_bands:p.grading_bands});
  return ok(out);
 }
 if(u.role!=='admin')fail(403,'Only administration can manage institution setup.');
 if(path==='/api/institution/security-posture'){if(method!=='GET')fail(405,'Security posture is read-only.');if([...params.keys()].length)fail(400,'Security posture only supports the authenticated school.');return ok(await institutionSecurityPosture(db,s,idleMs));}
 if(path==='/api/institution/operations-status'){
  if(method!=='GET')fail(405,'Operations status is read-only.');if([...params.keys()].length)fail(400,'Operations status only supports the current authenticated school.');
  return ok(await operationsStatus(db,s));
 }
 if(path==='/api/institution/operations-run'){
  if(method!=='POST')fail(405,'A manual check requires POST.');if([...params.keys()].length)fail(400,'The check only supports the current authenticated school.');
  const b=await readBody();if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length)fail(400,'No check parameters are accepted.');
  const report=await operationsManual(db,s);if(!report)fail(403,'This school does not match this deployment.');return ok(report);
 }
 if(path==='/api/institution/cutover-evidence'){if(method!=='GET')fail(405,'Cutover evidence is read-only.');if([...params.keys()].length)fail(400,'Evidence only supports the current authenticated school and current cut-off.');return ok(await cutoverEvidence(db,s));}
 if(path==='/api/institution/readiness'){if(method!=='GET')fail(405,'Readiness is read-only.');if([...params.keys()].length)fail(400,'Readiness only supports the current authenticated school.');return ok(await institutionReadiness(db,s));}
 const school=await db.one('SELECT name,campus,session,demo FROM schools WHERE id=?',[s]);
 const readVersion=row=>row?{id:row.id,revision:row.revision,base_revision:row.base_revision,school_session:row.school_session,intent:row.intent,status:row.status,policy:JSON.parse(row.payload),reason:row.reason,created_by:row.created_by,created_at:row.created_at,reviewed_by:row.reviewed_by,decision_reason:row.decision_reason,reviewed_at:row.reviewed_at}:null;
 if(path==='/api/institution/setup'&&method==='GET'){
  const offsetText=params.get('offset')||'0',offset=Number(offsetText);if(!/^\d+$/.test(offsetText)||!Number.isSafeInteger(offset)||offset>1000000)fail(400,'Invalid history page.');
  const latest=await db.one('SELECT * FROM institution_config_status WHERE school_id=? ORDER BY revision DESC LIMIT 1',[s]);
  const approved=await db.one("SELECT * FROM institution_config_status WHERE school_id=? AND school_session=? AND status='approved' ORDER BY revision DESC LIMIT 1",[s,school.session]);
  const versions=await db.all('SELECT * FROM institution_config_status WHERE school_id=? ORDER BY revision DESC LIMIT 20 OFFSET ?',[s,offset]);
  const total=(await db.one('SELECT COUNT(*) n FROM institution_config_versions WHERE school_id=?',[s])).n;
  const activeAdmins=(await db.one("SELECT COUNT(*) n FROM users WHERE school_id=? AND role='admin' AND active=1",[s])).n;
  const draft=latest?.school_session===school.session?JSON.parse(latest.payload):approved?JSON.parse(approved.payload):institutionEmpty();
  const activePolicy=approved?JSON.parse(approved.payload):institutionEmpty();
  return ok({school,timezone:'Asia/Karachi',currency:'PKR',attendance_mode:'manual',launch_enabled:false,active_admins:activeAdmins,latest:readVersion(latest),approved:readVersion(approved),policy:draft,base_revision:latest?.revision??0,
   gates:institutionReferences.map(([key,label])=>({key,label,proposed_reference:draft.references[key],approved_reference:activePolicy.references[key],status:activePolicy.references[key]?'reference_recorded':'missing',verified:false})),
   versions:versions.map(readVersion),total,offset,page_size:20});
 }
 if(path==='/api/institution/setup/revisions'&&method==='POST'){
  const b=await readBody();
  if(typeof b.request_id!=='string'||! /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(b.request_id)||!Number.isInteger(b.base_revision)||b.base_revision<0||b.base_revision>1000000||typeof b.submit!=='boolean')fail(400,'Valid request ID, base revision and action required.');
  if(typeof b.reason!=='string'||b.reason.trim().length<3||b.reason.length>300)fail(400,'Provide a short change reason.');
  const requestKey=b.request_id.toLowerCase(),intent=b.submit?'submitted':'draft',policy=institutionValidate(b.policy,b.submit,fail),payload=JSON.stringify(policy),reason=b.reason.trim();
  const old=await db.one('SELECT * FROM institution_config_status WHERE school_id=? AND request_key=?',[s,requestKey]);
  if(old){if(old.created_by!==u.id||old.base_revision!==b.base_revision||old.intent!==intent||old.payload!==payload||old.reason!==reason)fail(409,'Request ID was used with other configuration details.');return ok({version:readVersion(old),replayed:true})}
  const latest=await db.one('SELECT revision,status FROM institution_config_status WHERE school_id=? ORDER BY revision DESC LIMIT 1',[s]);
  if((latest?.revision??0)!==b.base_revision||latest?.status==='pending')fail(409,'Configuration changed or a review is pending. Reload the workspace.');
  const id=uuid(),rev=b.base_revision+1,at=now();
  await db.batch([op('INSERT INTO institution_config_versions VALUES(?,?,?,?,?,?,?,?,?,?,?)',id,s,rev,b.base_revision,school.session,requestKey,intent,payload,reason,u.id,at),audit(b.submit?'institution.configuration_submitted':'institution.draft_saved',id)]);
  return ok({version:readVersion(await db.one('SELECT * FROM institution_config_status WHERE school_id=? AND id=?',[s,id])),replayed:false},201);
 }
 const m=path.match(/^\/api\/institution\/setup\/revisions\/([^/]+)\/decision$/);
 if(m&&method==='POST'){
  const b=await readBody(),r=await db.one('SELECT * FROM institution_config_status WHERE school_id=? AND id=?',[s,m[1]]);
  if(!r)fail(404,'Configuration revision not found.');
  if(!['approved','rejected','withdrawn'].includes(b.decision)||typeof b.reason!=='string'||b.reason.trim().length<3||b.reason.length>300)fail(400,'Choose a decision and short reason.');
  const reason=b.reason.trim();
  if(r.status!== 'pending'){if(r.status===b.decision&&r.reviewed_by===u.id&&r.decision_reason===reason)return ok({version:readVersion(r),replayed:true});fail(409,'This revision has already been decided or is a draft.');}
  if((b.decision==='withdrawn')!==(r.created_by===u.id)&&!(soleAdmin(u)&&b.decision!=='withdrawn'))fail(403,'Only the submitter can withdraw; a different administrator must approve or reject.');
  if(b.decision==='approved'){if(r.school_session!==school.session)fail(409,'Academic session changed; reject this revision and create a new one.');institutionValidate(JSON.parse(r.payload),true,fail)}
  await db.batch([op('INSERT INTO institution_config_decisions VALUES(?,?,?,?,?,?)',s,r.id,b.decision,reason,u.id,now()),audit('institution.configuration_'+b.decision,r.id)]);
  return ok({version:readVersion(await db.one('SELECT * FROM institution_config_status WHERE school_id=? AND id=?',[s,r.id])),replayed:false},201);
 }
 fail(404,'Institution setup operation not found.');
}

