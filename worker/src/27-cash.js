// Daily cash closing: count the notes, compare with the ledger, and let a second person confirm.
const CASH_NOTES=[5000,1000,500,100,75,50,20,10,1];
/** @param {{db:any,u:any,path:string,method:string,params:URLSearchParams,readBody:()=>Promise<any>,fail:any,uuid:()=>string,now:()=>string}} input */
async function cashApi({db,u,path,method,params,readBody,fail,uuid,now}){
 const school=u.school_id,admin=u.role==='admin',ok=(data,status=200)=>({status,data}),today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Karachi'});
 if(!['admin','accountant'].includes(u.role))fail(403,'Finance access is not available.');
 const day=v=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||isNaN(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v||v>today)fail(400,'Choose today or an earlier date.');return v};
 const audit=(event,id)=>({sql:'INSERT INTO audit VALUES(?,?,?,?,?,?)',args:[uuid(),school,u.id,event,id,now()]});
 const ledger=async on=>(await db.one('SELECT COALESCE(SUM(amount),0) AS n FROM finance_cash_book WHERE school_id=? AND posted_on<=?',[school,on])).n;
 if(path==='/api/finance/cash/waiting'&&method==='GET')return ok({waiting:admin?(await db.one("SELECT COUNT(*) AS n FROM finance_cash_status WHERE school_id=? AND status='submitted' AND counted_by<>?",[school,u.id])).n:0});
 if(path==='/api/finance/cash'&&method==='GET'){
  const on=day(params.get('day')||today),from=on.slice(0,7)+'-01',to=on.slice(0,7)+'-31';
  const [book,counts,first,last,pending]=await Promise.all([
   // One pass over the ledger: everything before the month as one sum, then each day by type and person.
   db.all(`WITH b AS MATERIALIZED(SELECT CASE WHEN posted_on<? THEN '' ELSE posted_on END AS on_day,kind,actor_id,amount FROM finance_cash_book WHERE school_id=? AND posted_on<=?)
    SELECT b.on_day,CASE WHEN b.on_day=? THEN b.kind ELSE '' END AS kind,CASE WHEN b.on_day=? THEN COALESCE(x.name,'') ELSE '' END AS person,COUNT(*) AS entries,
     SUM(MAX(b.amount,0)) AS money_in,SUM(MAX(-b.amount,0)) AS money_out FROM b LEFT JOIN users x ON x.school_id=? AND x.id=b.actor_id GROUP BY 1,2,3 ORDER BY 1,2,3`,[from,school,to,on,on,school]),
   db.all('SELECT s.*,a.name AS counted_by_name,z.name AS decided_by_name FROM finance_cash_status s JOIN users a ON a.school_id=s.school_id AND a.id=s.counted_by LEFT JOIN users z ON z.school_id=s.school_id AND z.id=s.decided_by WHERE s.school_id=? AND s.counted_on BETWEEN ? AND ? ORDER BY s.counted_on DESC,s.counted_at DESC,s.id LIMIT 200',[school,from,to]),
   db.one("SELECT MIN(counted_on) AS d FROM finance_cash_status WHERE school_id=? AND status<>'rejected'",[school]),
   db.one("SELECT counted_on,difference,status FROM finance_cash_status WHERE school_id=? AND status<>'rejected' AND counted_on<? ORDER BY counted_on DESC LIMIT 1",[school,on]),
   db.one(`SELECT COUNT(*) AS n FROM finance_approval_requests r WHERE r.school_id=? AND NOT EXISTS(SELECT 1 FROM finance_approval_decisions d WHERE d.school_id=r.school_id AND d.request_id=r.id)
    AND ('cash' IN(COALESCE(json_extract(r.payload,'$.debit_account'),''),COALESCE(json_extract(r.payload,'$.credit_account'),''),COALESCE(json_extract(r.payload,'$.account'),''))
     OR (r.kind='receipt_reverse' AND EXISTS(SELECT 1 FROM payments p WHERE p.school_id=r.school_id AND p.id=json_extract(r.payload,'$.target_id') AND p.method='Cash')))`,[school])]);
  const through=end=>book.reduce((sum,r)=>r.on_day<=end?sum+r.money_in-r.money_out:sum,0),active=new Set(counts.filter(c=>c.status!=='rejected').map(c=>c.counted_on)),lines=book.filter(r=>r.on_day===on);
  const money_in=lines.reduce((n,r)=>n+r.money_in,0),money_out=lines.reduce((n,r)=>n+r.money_out,0),expected=through(on);
  return ok({day:on,today,opening:expected-money_in+money_out,money_in,money_out,expected,lines:lines.map(({on_day,...r})=>r),last:last||null,pending:pending.n,
   // Cash entries dated on a counted day but recorded afterwards show up here instead of passing unseen.
   counts:counts.map(({notes,...c})=>({...c,notes:JSON.parse(notes),changed_later:through(c.counted_on)-c.expected,can_decide:admin&&c.status==='submitted'&&(moneyAdmin(u)||c.counted===c.expected)&&(c.counted_by!==u.id||soleAdmin(u))})),
   missed:first.d?[...new Set(book.map(r=>r.on_day))].filter(d=>d&&d>=first.d&&d<today&&!active.has(d)):[],
   later:!!await db.one("SELECT 1 FROM finance_cash_status WHERE school_id=? AND status<>'rejected' AND counted_on>?",[school,on])});
 }
 if(path==='/api/finance/cash'&&method==='POST'){
  const b=await readBody(),id=typeof b.request_id==='string'?b.request_id.toLowerCase():'',on=day(b.day),note=typeof b.note==='string'?b.note.trim():'';
  if(!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id))fail(400,'A unique request ID is required.');if(note.length>300)fail(400,'The note can hold up to 300 characters.');
  if(!b.notes||typeof b.notes!=='object'||Array.isArray(b.notes)||Object.keys(b.notes).some(k=>!CASH_NOTES.includes(Number(k))||String(Number(k))!==k))fail(400,'Enter how many of each note you counted.');
  const notes={};for(const n of CASH_NOTES){const v=b.notes[n]??0;if(!Number.isSafeInteger(v)||v<0||v>100000)fail(400,'Enter whole numbers for the notes.');if(v)notes[n]=v}
  const counted=Object.entries(notes).reduce((n,[k,v])=>n+Number(k)*v,0),encoded=JSON.stringify(notes);if(counted>1e9)fail(400,'The total is too large.');
  const old=await db.one('SELECT * FROM finance_cash_counts WHERE id=?',[id]);
  if(old){if(old.school_id===school&&old.counted_by===u.id&&old.counted_on===on&&old.notes===encoded&&old.note===note)return ok({id,counted:old.counted,expected:old.expected,difference:old.counted-old.expected,replayed:true});fail(409,'Request identifier was used for different details.')}
  const block=await db.one("SELECT counted_on FROM finance_cash_status WHERE school_id=? AND status<>'rejected' AND counted_on>=? ORDER BY counted_on DESC LIMIT 1",[school,on]);
  if(block)fail(409,block.counted_on===on?'Cash for this day is already counted. An administrator can reject that count first.':'Cash was already counted for a later day ('+block.counted_on+').');
  const expected=await ledger(on);
  if(b.expected!==expected)fail(409,'A cash entry was recorded while you were counting. Close this form, check the new total and enter the count again.');
  if(counted!==expected&&note.length<3)fail(400,'The cash does not match. Write a short note about the difference.');
  await db.batch([{sql:'INSERT INTO finance_cash_counts VALUES(?,?,?,?,?,?,?,?,?)',args:[id,school,on,encoded,counted,expected,note,u.id,now()]},audit('finance.cash_counted',id)]);
  return ok({id,counted,expected,difference:counted-expected},201);
 }
 const decide=path.match(/^\/api\/finance\/cash\/([^/]+)\/decision$/);
 if(decide&&method==='POST'){
  if(!admin)fail(403,'Only an administrator can check a cash count.');
  const c=await db.one('SELECT * FROM finance_cash_status WHERE school_id=? AND id=?',[school,decide[1]]);if(!c)fail(404,'Cash count not found.');
  const b=await readBody(),reason=typeof b.reason==='string'?b.reason.trim():'';
  if(!['confirmed','rejected'].includes(b.decision))fail(400,'Choose confirm or reject.');if(reason.length>300)fail(400,'The note can hold up to 300 characters.');
  if(c.counted_by===u.id&&!soleAdmin(u))fail(403,'You counted this cash, so another administrator must check it.');
  if(c.status!=='submitted'){if(c.status===b.decision&&c.decided_by===u.id&&c.decision_reason===reason)return ok({id:c.id,status:c.status,replayed:true});fail(409,'This count was already checked.')}
  if(b.decision==='confirmed'&&c.difference!==0&&!moneyAdmin(u))fail(403,'The cash does not match, so the director must check it.');
  if((b.decision==='rejected'||c.difference!==0)&&reason.length<3)fail(400,b.decision==='rejected'?'Write why the count is rejected.':'The cash does not match. Write what was decided about the difference.');
  await db.batch([{sql:'INSERT INTO finance_cash_decisions VALUES(?,?,?,?,?,?)',args:[school,c.id,b.decision,reason,u.id,now()]},audit('finance.cash_'+b.decision,c.id)]);
  return ok({id:c.id,status:b.decision},201);
 }
 fail(404,'Cash route not found.');
}
