// Second-person control of concessions, tuition and privileged accounts.
// Database triggers enforce the same rules and apply an approved change atomically.
const controlAccountKinds=['account_create','account_enable','account_disable','account_reset'];
const controlReason=(v,fail)=>{if(typeof v!=='string'||v.trim().length<3||v.trim().length>300)fail(400,'Give a reason of 3–300 characters for the approver.');return v.trim()};
const controlRequestOp=({id,school,kind,target,from=null,to=null,subject=null,hash=null,reason,actor,at})=>({sql:'INSERT INTO control_requests VALUES(?,?,?,?,?,?,?,?,?,?,?)',args:[id,school,kind,target,from,to,subject&&JSON.stringify(subject),hash,reason,actor,at]});
export async function controlsApi({db,u,path,method,params,readBody,fail,uuid,now,credentials}){
 if(path!=='/api/controls'&&!path.startsWith('/api/controls/'))return null;
 if(!['admin','accountant'].includes(u.role))fail(403,'Approvals are restricted to administration and finance.');
 const school=u.school_id,ok=(data,status=200)=>({data,status});
 const audit=(event,entity,guard='')=>({sql:'INSERT INTO audit SELECT ?,?,?,?,?,?'+guard,args:[uuid(),school,u.id,event,entity,now()]});
 if(path==='/api/controls'&&method==='GET'){
  const status=params.get('status')||'',raw=params.get('offset')||'0';
  if(!['','pending','approved','rejected','withdrawn'].includes(status)||!/^\d{1,6}$/.test(raw))fail(400,'Select a valid approval status and page.');
  const counts=await db.one("SELECT COUNT(*) total,COALESCE(SUM(status='pending'),0) pending FROM control_status WHERE school_id=?",[school]);
  const total=await db.one("SELECT COUNT(*) n FROM control_status WHERE school_id=? AND (?='' OR status=?)",[school,status,status]);
  const rows=await db.all(`SELECT r.id,r.kind,r.target_id,r.old_value,r.new_value,r.reason,r.status,r.created_by,r.created_at,r.decision_reason,r.decided_at,m.name AS maker_name,d.name AS checker_name,
   CASE WHEN r.kind='student_concession' THEN (SELECT s.name||' · '||s.admission_no FROM students s WHERE s.school_id=r.school_id AND s.id=r.target_id)
    WHEN r.kind='class_fee' THEN (SELECT c.grade||' · '||c.section FROM classes c WHERE c.school_id=r.school_id AND c.id=r.target_id)
    WHEN r.kind='account_create' THEN json_extract(r.subject,'$.name')||' · '||json_extract(r.subject,'$.email')||' · '||json_extract(r.subject,'$.role')
    ELSE (SELECT t.name||' · '||t.email||' · '||t.role FROM users t WHERE t.school_id=r.school_id AND t.id=r.target_id) END AS target_label,
   (r.status='pending' AND EXISTS(SELECT 1 FROM control_reviewers v WHERE v.request_id=r.id AND v.user_id=?)) AS can_decide,
   (r.status='pending' AND r.created_by=?) AS can_withdraw
   FROM control_status r JOIN users m ON m.id=r.created_by LEFT JOIN users d ON d.id=r.decided_by WHERE r.school_id=? AND (?='' OR r.status=?) ORDER BY r.status<>'pending',r.created_at DESC,r.id LIMIT 100 OFFSET ?`,[u.id,u.id,school,status,status,Number(raw)]);
  return ok({requests:rows,total:total.n,pending:counts.pending,offset:Number(raw),page_size:100,status});
 }
 if(path==='/api/controls'&&method==='POST'){
  const b=await readBody(),kind=b.kind,reason=controlReason(b.reason,fail);
  if(!['student_concession','class_fee'].includes(kind))fail(400,'Choose a concession or class fee change.');
  if(typeof b.target_id!=='string'||!Number.isInteger(b.new_value)||b.new_value<0||b.new_value>100000000)fail(400,'Choose a record and a whole PKR amount.');
  const row=kind==='class_fee'?await db.one('SELECT monthly_fee AS value FROM classes WHERE school_id=? AND id=?',[school,b.target_id]):await db.one('SELECT concession AS value FROM students WHERE school_id=? AND id=?',[school,b.target_id]);
  if(!row)fail(404,'Record not found.');if(row.value===b.new_value)fail(409,'The record already has this value.');
  const id=uuid();await db.batch([controlRequestOp({id,school,kind,target:b.target_id,from:row.value,to:b.new_value,reason,actor:u.id,at:now()}),audit('control.'+kind+'_requested',b.target_id)]);
  return ok({id,pending_approval:true},201);
 }
 const single=path.match(/^\/api\/controls\/([^/]+)\/decision$/),bulk=path==='/api/controls/decisions';
 if((single||bulk)&&method==='POST'){
  const b=await readBody(),decision=b.decision,reason=controlReason(b.reason,fail);
  if(!['approved','rejected','withdrawn'].includes(decision))fail(400,'Approve, reject or withdraw the request.');
  const ids=bulk?b.ids:[single[1]];
  if(!Array.isArray(ids)||!ids.length||ids.length>50||ids.some(x=>typeof x!=='string')||new Set(ids).size!==ids.length)fail(400,'Choose 1–50 different requests.');
  const rows=await db.all('SELECT * FROM control_status WHERE school_id=? AND id IN(SELECT value FROM json_each(?))',[school,JSON.stringify(ids)]);
  if(rows.length!==ids.length)fail(404,'Approval request not found.');
  if(bulk&&rows.some(r=>controlAccountKinds.includes(r.kind)))fail(400,'Review account requests one at a time.');
  if(rows.some(r=>r.status!=='pending'))fail(409,'A request already has a final decision. Refresh the list.');
  if(decision==='withdrawn'){if(rows.some(r=>r.created_by!==u.id))fail(403,'Only the requester can withdraw a request.')}
  else for(const r of rows)if(!await db.one('SELECT 1 FROM control_reviewers WHERE request_id=? AND user_id=?',[r.id,u.id]))fail(403,'A different authorized person must review this request.');
  let code=null,hash=null;const r0=rows[0];
  // The requester holds the temporary password; the approver holds this code. Neither can open the account alone.
  if(decision==='approved'&&['account_create','account_reset'].includes(r0.kind)){code=credentials.generate().slice(0,16);hash=await credentials.bucket('activation:'+r0.target_id+':'+code)}
  await db.batch(rows.flatMap(r=>[{sql:'INSERT INTO control_decisions VALUES(?,?,?,?,?,?,?)',args:[r.id,school,decision,reason,hash,u.id,now()]},audit('control.'+r.kind+'_'+decision,r.target_id)]));
  return ok({count:rows.length,status:decision,...(code?{activation_code:code}:{})},201);
 }
 fail(404,'Approval route not found.');
}
