// Maker/checker finance controls. Approved financial events are posted atomically
// by database triggers; approval records cannot be edited or deleted.
const BANK_LINES=2000,bankDays=(a,b)=>Math.abs(Date.parse(a)-Date.parse(b))/864e5;
const bankOpenItems=async(db,school,s)=>{
 const [lines,events,refs]=await Promise.all([
  db.all('SELECT l.id,l.entry_on,l.amount,l.reference FROM finance_bank_lines l LEFT JOIN finance_bank_matches m ON m.school_id=l.school_id AND m.line_id=l.id WHERE l.school_id=? AND l.statement_id=? AND m.line_id IS NULL ORDER BY l.entry_on,l.rowid',[school,s.id]),
  db.all(`WITH used AS MATERIALIZED(SELECT m.event_id FROM finance_bank_matches m JOIN finance_bank_lines l ON l.school_id=m.school_id AND l.id=m.line_id WHERE l.school_id=? AND l.statement_id=? UNION ALL SELECT event_id FROM finance_bank_deferred WHERE school_id=? AND statement_id=?)
   SELECT b.event_id,b.posted_on,b.document_no,b.description,b.amount FROM finance_bank_eligible b LEFT JOIN used ON used.event_id=b.event_id WHERE b.school_id=? AND b.statement_id=? AND used.event_id IS NULL ORDER BY b.posted_on,b.event_id`,[school,s.id,school,s.id,school,s.id]),
  db.all("SELECT event_id,external_reference FROM finance_journal WHERE school_id=? AND posted_on<=? AND (debit_account='bank' OR credit_account='bank') AND external_reference<>''",[school,s.month+'-31'])]);
 const known=new Map(refs.map(r=>[r.event_id,r.external_reference]));
 return {lines,events:events.map(e=>({...e,reference:known.get(e.event_id)||''}))};
};
// Words that can identify a transaction: at least five characters and containing a digit, compared without punctuation.
const bankTokens=v=>{const up=String(v||'').toUpperCase(),parts=up.match(/[A-Z0-9]+(?:[-/._][A-Z0-9]+)*/g)||[],out=new Set();for(const p of parts)for(const t of [p.replace(/[^A-Z0-9]/g,''),...p.split(/[^A-Z0-9]/)])if(t.length>=5&&/\d/.test(t))out.add(t);return out};
// Proposes a pair only when the amount is equal and no other line or entry fits as well. A person confirms every proposal.
export function bankSuggestions(lines,events){
 const found=[],usedLine=new Set(),usedEvent=new Set();
 const round=(fits,reason)=>{const byLine=new Map(),byEvent=new Map();
  for(const [l,e] of fits){(byLine.get(l)??byLine.set(l,new Set()).get(l)).add(e);(byEvent.get(e)??byEvent.set(e,new Set()).get(e)).add(l)}
  for(const [l,es] of byLine){const [e]=es;if(es.size!==1||byEvent.get(e).size!==1)continue;usedLine.add(l);usedEvent.add(e);found.push({line_id:l.id,entry_on:l.entry_on,line_reference:l.reference,amount:l.amount,event_id:e.event_id,posted_on:e.posted_on,document_no:e.document_no,description:e.description,reason})}};
 const index=new Map();for(const e of events)for(const t of new Set([...bankTokens(e.reference),...bankTokens(e.document_no)])){const k=e.amount+':'+t;(index.get(k)??index.set(k,[]).get(k)).push(e)}
 // A piece shared by several entries, such as the year in a receipt number, does not identify any of them.
 for(const [k,es] of index)if(es.length>1)index.delete(k);
 round(lines.flatMap(l=>[...bankTokens(l.reference)].flatMap(t=>(index.get(l.amount+':'+t)||[]).map(e=>[l,e]))),'reference');
 const sums=new Map();for(const e of events)if(!usedEvent.has(e))(sums.get(e.amount)??sums.set(e.amount,[]).get(e.amount)).push(e);
 round(lines.filter(l=>!usedLine.has(l)).flatMap(l=>(sums.get(l.amount)||[]).filter(e=>bankDays(e.posted_on,l.entry_on)<=5).map(e=>[l,e])),'date');
 return found;
}
export async function enterpriseFinanceApi({db,u,path,method,params,readBody,fail,uuid,now,strictFinance=false}){
 if(!path.startsWith('/api/finance/'))return null;
 if(path==='/api/finance/cash'||path.startsWith('/api/finance/cash/'))return cashApi({db,u,path,method,params,readBody,fail,uuid,now});
 if(!['admin','accountant'].includes(u.role))fail(403,'Finance access is not available.');
 const school=u.school_id,admin=u.role==='admin',ok=(data,status=200)=>({status,data}),today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Karachi'});
 const policy=await db.one('SELECT school_id FROM finance_control_policy WHERE school_id=?',[school]),controlled=!!policy||strictFinance;
 const relevant=path.startsWith('/api/finance/approvals')||path.startsWith('/api/finance/bank')||path==='/api/finance/adjustments'||path.startsWith('/api/finance/operations')||path==='/api/finance/suppliers';
 if(!relevant){
  if(controlled&&method==='POST'&&(path==='/api/finance/vouchers'||path==='/api/finance/close-period'||/^\/api\/finance\/(payments|vouchers)\/[^/]+\/reverse$/.test(path)))fail(409,'Submit a financial approval request. Direct posting is disabled.');
  return null;
 }
 if(!['admin','accountant'].includes(u.role))fail(403,'Finance access is not available.');
 const text=(v,label,min=1,max=300)=>{if(typeof v!=='string'||v.trim().length<min||v.length>max)fail(400,label+' must be '+min+'–'+max+' characters.');return v.trim()};
 const date=(v,label='Date')=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||isNaN(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v||v>today)fail(400,label+' must be a valid non-future date.');return v};
 const month=v=>{if(typeof v!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(v)||v>today.slice(0,7))fail(400,'Choose a valid reporting month.');return v};
 const key=v=>{if(typeof v!=='string'||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v))fail(400,'A unique request ID is required.');return v.toLowerCase()};
 const amt=(v,signed=false,zero=false)=>{if(!Number.isSafeInteger(v)||Math.abs(v)>100000000||(!zero&&v===0)||(!signed&&v<0))fail(400,'Enter a valid whole PKR amount.');return v};
 const audit=(event,id)=>({sql:'INSERT INTO audit VALUES(?,?,?,?,?,?)',args:[uuid(),school,u.id,event,id,now()]});
 const source=async(table,id)=>{const r=await db.one('SELECT * FROM '+table+' WHERE school_id=? AND id=?',[school,id]);if(!r)fail(404,'Financial record not found.');return r};
 const open=async(on)=>{if(await db.one('SELECT 1 FROM finance_period_closures WHERE school_id=? AND closed_through>=?',[school,on.slice(0,7)]))fail(409,'This financial period is closed.');};
 const accounts=['cash','bank','clearing','other-assets','equipment','payables','equity','other-income','salary','rent','utilities','supplies','maintenance','other-expense'];
 const operationKinds=['salary_accrue','supplier_bill','obligation_pay','obligation_credit','obligation_debit','advance_receive','advance_apply','advance_refund','fee_refund'];
 const funds=['cash','bank'],expense=['rent','utilities','supplies','maintenance','other-expense','equipment','other-assets'];
 async function normalizeOperation(raw){
  const workflow=raw.workflow;if(!operationKinds.includes(workflow))fail(400,'Invalid operational finance action.');
  const target_id=text(raw.target_id,'Record identifier',1,160),posted_on=date(raw.posted_on),amount=amt(raw.amount),reason=text(raw.reason,'Reason',3);
  let related_id='',period='',account='',reference=raw.reference?text(raw.reference,'Reference',1,120):'';
  if(workflow==='salary_accrue'){
   const staff=await source('staff_profiles',target_id);period=month(raw.period);account='salary';
   if(period!==posted_on.slice(0,7)||staff.status!=='active'||staff.joined_on>posted_on)fail(400,'Select an active staff member and posting date in the payroll month.');
  }else if(workflow==='supplier_bill'){
   await source('finance_suppliers',target_id);if(!expense.includes(raw.account))fail(400,'Select an expense or asset account.');
   account=raw.account;reference=text(raw.reference,'Supplier invoice number',1,120);
   const due=raw.period;if(typeof due!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(due)||isNaN(Date.parse(due))||new Date(due).toISOString().slice(0,10)!==due||due<posted_on)fail(400,'Choose a valid due date on or after the posting date.');period=due;
  }else if(['obligation_pay','obligation_credit','obligation_debit'].includes(workflow)){
   const obligation=await source('finance_obligation_balances',target_id);
   if(posted_on<obligation.posted_on)fail(400,'Posting cannot precede the obligation.');
   
   if(workflow==='obligation_pay'){if(!funds.includes(raw.account))fail(400,'Select cash or bank.');account=raw.account}
  }else if(workflow==='advance_receive'){
   const pupil=await source('students',target_id);if(pupil.status!=='active'||posted_on<pupil.admitted)fail(400,'Select an active student.');
   if(!funds.includes(raw.account))fail(400,'Select cash or bank.');account=raw.account;
  }else if(workflow==='advance_apply'||workflow==='advance_refund'){
   const advance=await source('finance_advance_balances',target_id);if(posted_on<advance.posted_on)fail(409,'Date precedes the available deposit.');
   if(workflow==='advance_apply'){
    related_id=text(raw.related_id,'Invoice identifier',1,160);const invoice=await source('finance_invoice_totals',related_id);
    if(invoice.student_id!==advance.target_id)fail(404,'Invoice does not belong to this student.');
    if(posted_on<invoice.month+'-01')fail(400,'Application cannot precede the billing period.');
   }else{if(!funds.includes(raw.account))fail(400,'Select cash or bank.');account=raw.account}
  }else if(workflow==='fee_refund'){
   const receipt=await source('payments',target_id);
   if(posted_on<receipt.paid_on||amount>receipt.amount)fail(400,'Refund date or amount is invalid.');
   if(await db.one('SELECT 1 FROM challans WHERE school_id=? AND id=? AND month>?',[school,receipt.challan_id,posted_on.slice(0,7)]))fail(409,'This fee was paid before its month. Reverse the full receipt, or refund after the month starts.');
   if(!funds.includes(raw.account))fail(400,'Select the externally used cash or bank account.');account=raw.account;
  }
  return {workflow,target_id,related_id,period,posted_on,amount,account,reference,reason};
 }
 if(path==='/api/finance/suppliers'&&method==='POST'){
  const b=await readBody(),id=key(b.request_id),code=text(b.code,'Supplier code',1,50),name=text(b.name,'Supplier name',2,120);
  const old=await db.one('SELECT * FROM finance_suppliers WHERE school_id=? AND id=?',[school,id]);
  if(old){if(old.code===code&&old.name===name)return ok({id,replayed:true});fail(409,'Request identifier already used.');}
  await db.batch([{sql:'INSERT INTO finance_suppliers VALUES(?,?,?,?,?,?)',args:[id,school,code,name,u.id,now()]},audit('finance.supplier_created',id)]);
  return ok({id},201);
 }
 if(path==='/api/finance/operations'&&method==='GET'){
  const m=month(params.get('month')),q=(params.get('q')??'').trim().toLowerCase();
  if(q.length>100||[...params.keys()].some(k=>!['month','q'].includes(k))||params.getAll('q').length>1||params.getAll('month').length!==1)fail(400,'Enter a valid finance search of at most 100 characters.');
  // Search before applying display limits; unique codes/identifiers can retrieve entries beyond the first page.
  const [obligations,advances,history,suppliers,staff,students,pending]=await Promise.all([
   db.all("SELECT b.* FROM finance_obligation_balances b WHERE b.school_id=? AND (b.balance<>0 OR b.posted_on BETWEEN ? AND ?) AND (?='' OR instr(lower(b.party_name||' '||b.reference||' '||b.id),?)>0 OR EXISTS(SELECT 1 FROM finance_suppliers s WHERE s.school_id=b.school_id AND s.id=b.target_id AND instr(lower(s.code),?)>0) OR EXISTS(SELECT 1 FROM staff_profiles f WHERE f.school_id=b.school_id AND f.id=b.target_id AND instr(lower(f.staff_no),?)>0)) ORDER BY b.posted_on DESC,b.id LIMIT 201",[school,m+'-01',m+'-31',q,q,q,q]),
   db.all("SELECT a.* FROM finance_advance_balances a WHERE a.school_id=? AND (a.balance<>0 OR a.posted_on BETWEEN ? AND ?) AND (?='' OR instr(lower(a.student_name||' '||a.reference||' '||a.id),?)>0 OR EXISTS(SELECT 1 FROM students s WHERE s.school_id=a.school_id AND s.id=a.target_id AND instr(lower(s.admission_no),?)>0)) ORDER BY a.posted_on DESC,a.id LIMIT 201",[school,m+'-01',m+'-31',q,q,q]),
   db.all("SELECT o.*,j.document_no,j.kind AS label,j.debit_account,j.credit_account FROM finance_operations o JOIN finance_operational_journal j ON j.school_id=o.school_id AND j.source_id=o.id WHERE o.school_id=? AND o.posted_on BETWEEN ? AND ? AND (?='' OR instr(lower(o.reference||' '||o.reason||' '||j.document_no||' '||o.id),?)>0) ORDER BY o.posted_on DESC,o.created_at DESC,o.id LIMIT 201",[school,m+'-01',m+'-31',q,q]),
   db.all("SELECT id,code,name FROM finance_suppliers WHERE school_id=? AND (?='' OR instr(lower(code||' '||name||' '||id),?)>0) ORDER BY name,id LIMIT 501",[school,q,q]),
   db.all("SELECT id,staff_no,name,designation FROM staff_profiles WHERE school_id=? AND status='active' AND (?='' OR instr(lower(staff_no||' '||name||' '||id),?)>0) ORDER BY name,id LIMIT 501",[school,q,q]),
   db.all("SELECT id,admission_no,name FROM students WHERE school_id=? AND status='active' AND (?='' OR instr(lower(admission_no||' '||name||' '||id),?)>0) ORDER BY name,id LIMIT 501",[school,q,q]),
   db.one("SELECT COUNT(*) n FROM finance_approval_requests r WHERE r.school_id=? AND json_extract(r.payload,'$.workflow') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM finance_approval_decisions d WHERE d.school_id=r.school_id AND d.request_id=r.id)",[school])
  ]);
  return ok({month:m,q,operations_pending:pending.n,obligations:obligations.slice(0,200),advances:advances.slice(0,200),history:history.slice(0,200),suppliers:suppliers.slice(0,500),staff:staff.slice(0,500),students:students.slice(0,500),truncated:obligations.length>200||advances.length>200||history.length>200||suppliers.length>500||staff.length>500||students.length>500});
 }
 if(path==='/api/finance/approvals'&&method==='GET'){
  const filter=params.get('status')??'',rawOffset=params.get('offset')??'0',offset=Number(rawOffset),pageSize=100;
  if(!['','pending','approved','rejected'].includes(filter)||!/^\d+$/.test(rawOffset)||!Number.isSafeInteger(offset)||offset>1000000||[...params.keys()].some(k=>!['status','offset'].includes(k))||params.getAll('status').length>1||params.getAll('offset').length>1)fail(400,'Select a valid approval status and page.');
  // Count and page from the same tenant-scoped statement; pending requests remain accessible at any volume.
  const rows=await db.all(`WITH scoped AS MATERIALIZED (
    SELECT r.*,maker.name AS maker_name,d.decision,d.reason AS decision_reason,d.decided_by,d.decided_at,checker.name AS checker_name,COALESCE(d.decision,'pending') AS status
    FROM finance_approval_requests r JOIN users maker ON maker.school_id=r.school_id AND maker.id=r.created_by
    LEFT JOIN finance_approval_decisions d ON d.school_id=r.school_id AND d.request_id=r.id
    LEFT JOIN users checker ON checker.school_id=d.school_id AND checker.id=d.decided_by WHERE r.school_id=?
   ), counts AS (SELECT COUNT(*) AS all_count,COALESCE(SUM(status='pending'),0) AS pending_count,COALESCE(SUM(status='approved'),0) AS approved_count,COALESCE(SUM(status='rejected'),0) AS rejected_count,COALESCE(SUM(status='pending' AND json_extract(payload,'$.workflow') IS NOT NULL),0) AS operations_pending FROM scoped),
   page AS (SELECT * FROM scoped WHERE (?='' OR status=?) ORDER BY status<>'pending',created_at DESC,id DESC LIMIT ? OFFSET ?)
   SELECT page.*,counts.*,CASE json_extract(page.payload,'$.workflow')
    WHEN 'salary_accrue' THEN (SELECT name FROM staff_profiles f WHERE f.school_id=page.school_id AND f.id=json_extract(page.payload,'$.target_id'))
    WHEN 'supplier_bill' THEN (SELECT name FROM finance_suppliers f WHERE f.school_id=page.school_id AND f.id=json_extract(page.payload,'$.target_id'))
    WHEN 'advance_receive' THEN (SELECT name FROM students f WHERE f.school_id=page.school_id AND f.id=json_extract(page.payload,'$.target_id'))
    WHEN 'obligation_pay' THEN (SELECT party_name FROM finance_obligation_balances f WHERE f.school_id=page.school_id AND f.id=json_extract(page.payload,'$.target_id'))
    WHEN 'obligation_credit' THEN (SELECT party_name FROM finance_obligation_balances f WHERE f.school_id=page.school_id AND f.id=json_extract(page.payload,'$.target_id'))
    WHEN 'obligation_debit' THEN (SELECT party_name FROM finance_obligation_balances f WHERE f.school_id=page.school_id AND f.id=json_extract(page.payload,'$.target_id'))
    WHEN 'advance_apply' THEN (SELECT student_name FROM finance_advance_balances f WHERE f.school_id=page.school_id AND f.id=json_extract(page.payload,'$.target_id'))
    WHEN 'advance_refund' THEN (SELECT student_name FROM finance_advance_balances f WHERE f.school_id=page.school_id AND f.id=json_extract(page.payload,'$.target_id'))
    WHEN 'fee_refund' THEN (SELECT receipt_no FROM payments f WHERE f.school_id=page.school_id AND f.id=json_extract(page.payload,'$.target_id'))
   END AS target_label FROM counts LEFT JOIN page ON 1=1 ORDER BY page.status<>'pending',page.created_at DESC,page.id DESC`,[school,filter,filter,pageSize,offset]);
  const first=rows[0],counts={all:first.all_count,pending:first.pending_count,approved:first.approved_count,rejected:first.rejected_count,operations_pending:first.operations_pending};
  return ok({controlled,counts,total:counts[filter||'all'],offset,page_size:pageSize,status:filter,requests:rows.filter(r=>r.id).map(({all_count,pending_count,approved_count,rejected_count,operations_pending,...r})=>({...r,payload:JSON.parse(r.payload)}))});
 }
 if(path==='/api/finance/approvals'&&method==='POST'){
  const b=await readBody(),requestKey=key(b.request_id),kind=b.kind,raw=b.payload;
  if(!raw||typeof raw!=='object'||Array.isArray(raw))fail(400,'Approval details are required.');
  let payload;
  if(kind==='voucher'&&raw.workflow!==undefined){
   payload=await normalizeOperation(raw);
  }else if(kind==='voucher'){
   if(!accounts.includes(raw.debit_account)||!accounts.includes(raw.credit_account)||raw.debit_account===raw.credit_account)fail(400,'Choose two distinct eligible accounts.');
   payload={posted_on:date(raw.posted_on),debit_account:raw.debit_account,credit_account:raw.credit_account,amount:amt(raw.amount),description:text(raw.description,'Description',3),reference:raw.reference?text(raw.reference,'Reference',1,120):''};
  }else if(['receipt_reverse','voucher_reverse','fee_credit','fee_debit'].includes(kind)){
   const target=text(raw.target_id,'Record ID',1,160),record=await source(kind==='receipt_reverse'?'payments':kind==='voucher_reverse'?'finance_vouchers':'challans',target),posted_on=date(raw.posted_on),reason=text(raw.reason,'Reason',3);
   if(posted_on<(record.paid_on||record.posted_on||record.month+'-01'))fail(400,'Posting date cannot precede the original record.');
   payload={target_id:target,posted_on,reason,...(kind.startsWith('fee_')?{amount:amt(raw.amount)}:{})};
  }else if(kind==='period_close'){
   const m=month(raw.month);if(m>=today.slice(0,7)||raw.confirm!==true)fail(400,'Choose a completed month and explicitly confirm review.');
   payload={month:m,reason:text(raw.reason,'Reason',3)};
  }else if(kind==='bank_finalize'){
   const target=text(raw.target_id,'Statement ID',1,100),s=await source('finance_bank_statements',target);
   if(s.month>=today.slice(0,7))fail(400,'Only completed months can be finalized.');
   payload={target_id:target,reason:text(raw.reason,'Reason',3)};
  }else fail(400,'Invalid financial action.');
  const encoded=JSON.stringify(payload),existing=await db.one('SELECT * FROM finance_approval_requests WHERE school_id=? AND request_key=?',[school,requestKey]);
  if(existing){if(existing.kind!==kind||existing.payload!==encoded||existing.created_by!==u.id)fail(409,'Request identifier was used for different details.');return ok({id:existing.id,replayed:true});}
  if(payload.posted_on)await open(payload.posted_on);
  const id=uuid(),result=await db.batch([{sql:'INSERT INTO finance_approval_requests VALUES(?,?,?,?,?,?,?) ON CONFLICT(school_id,request_key) DO NOTHING',args:[id,school,requestKey,kind,encoded,u.id,now()]},{sql:'INSERT INTO audit SELECT ?,?,?,?,?,? WHERE changes()>0',args:[uuid(),school,u.id,'finance.approval_requested',id,now()]}]);
  if(!result[0].changes){const old=await db.one('SELECT * FROM finance_approval_requests WHERE school_id=? AND request_key=?',[school,requestKey]);if(!old||old.kind!==kind||old.payload!==encoded||old.created_by!==u.id)fail(409,'Request conflict.');return ok({id:old.id,replayed:true});}
  return ok({id,status:'pending'},201);
 }
 const decision=path.match(/^\/api\/finance\/approvals\/([^/]+)\/decision$/);
 if(decision&&method==='POST'){
  if(!admin)fail(403,'Only an administrator may review requests.');
  const request=await source('finance_approval_requests',decision[1]),b=await readBody(),reason=text(b.reason,'Decision reason',3);
  if(!['approved','rejected'].includes(b.decision))fail(400,'Select approve or reject.');
  if(!moneyAdmin(u)&&!(b.decision==='rejected'&&request.created_by===u.id))fail(403,'Only the director can approve this.');
  if(request.created_by===u.id&&!soleAdmin(u))fail(403,'You cannot approve or reject your own request.');
  const old=await db.one('SELECT * FROM finance_approval_decisions WHERE school_id=? AND request_id=?',[school,request.id]);
  if(old){if(old.decision===b.decision&&old.reason===reason&&old.decided_by===u.id)return ok({id:request.id,status:old.decision,replayed:true});fail(409,'This request already has a final decision.');}
  await db.batch([{sql:'INSERT INTO finance_approval_decisions VALUES(?,?,?,?,?,?)',args:[school,request.id,b.decision,reason,u.id,now()]},audit('finance.approval_'+b.decision,request.id)]);
  return ok({id:request.id,status:b.decision},201);
 }
 if(path==='/api/finance/adjustments'&&method==='GET'){
  const id=text(params.get('challan_id'),'Invoice ID',1,160);await source('challans',id);
  return ok(await db.all('SELECT * FROM finance_fee_adjustments WHERE school_id=? AND challan_id=? ORDER BY posted_on,created_at',[school,id]));
 }
 if(path==='/api/finance/bank'&&method==='GET'){
  const m=month(params.get('month')),page=100,offset=k=>{const v=params.get(k)||'0';if(!/^\d{1,5}$/.test(v))fail(400,'Choose a valid page.');return Number(v)},show=k=>{const v=params.get(k)||'all';if(!['all','open'].includes(v))fail(400,'Choose a valid list.');return v==='open'};
  const lineOffset=offset('line_offset'),bookOffset=offset('book_offset'),openLines=show('lines'),openBook=show('book');
  const statements=await db.all('SELECT * FROM finance_bank_status WHERE school_id=? AND month=? ORDER BY created_at DESC LIMIT 20',[school,m]),statement=statements.find(x=>x.status!=='void')||null;
  // Every ledger entry carries its state, so the page never has to work it out from a partial list.
  const [lines,book,opening]=await Promise.all([
   statement?db.all('SELECT l.*,m.event_id,COUNT(*) OVER() AS rows_total FROM finance_bank_lines l LEFT JOIN finance_bank_matches m ON m.school_id=l.school_id AND m.line_id=l.id WHERE l.school_id=? AND l.statement_id=?'+(openLines?' AND m.event_id IS NULL':'')+' ORDER BY l.entry_on,l.rowid LIMIT ? OFFSET ?',[school,statement.id,page,lineOffset]):[],
   statement?db.all(`WITH used AS MATERIALIZED(SELECT m.event_id FROM finance_bank_matches m JOIN finance_bank_lines l ON l.school_id=m.school_id AND l.id=m.line_id WHERE l.school_id=? AND l.statement_id=?)
    SELECT b.*,used.event_id IS NOT NULL AS matched,d.reason AS deferred_reason,COUNT(*) OVER() AS rows_total FROM finance_bank_eligible b LEFT JOIN used ON used.event_id=b.event_id LEFT JOIN finance_bank_deferred d ON d.school_id=b.school_id AND d.statement_id=b.statement_id AND d.event_id=b.event_id
    WHERE b.school_id=? AND b.statement_id=?`+(openBook?' AND used.event_id IS NULL AND d.event_id IS NULL':'')+' ORDER BY b.posted_on,b.event_id LIMIT ? OFFSET ?',[school,statement.id,school,statement.id,page,bookOffset])
    :db.all("SELECT *,0 AS matched,NULL AS deferred_reason,COUNT(*) OVER() AS rows_total FROM finance_bank_book WHERE school_id=? AND posted_on BETWEEN ? AND ? ORDER BY posted_on,event_id LIMIT ? OFFSET ?",[school,m+'-01',m+'-31',page,bookOffset]),
   db.one('SELECT COALESCE(SUM(amount),0) AS amount FROM finance_bank_book WHERE school_id=? AND posted_on<?',[school,m+'-01'])]);
  const strip=rows=>rows.map(({rows_total,...r})=>r);
  return ok({month:m,statements,statement,lines:strip(lines),line_total:lines[0]?.rows_total||0,line_offset:lineOffset,book:strip(book),book_total:book[0]?.rows_total||0,book_offset:bookOffset,page_size:page,book_opening:opening.amount});
 }
 if(path==='/api/finance/bank'&&method==='POST'){
  const b=await readBody(),m=month(b.month),id=key(b.request_id),opening=amt(b.opening,true,true),closing=amt(b.closing,true,true),reference=text(b.reference,'Statement reference',3,120);
  if(!Array.isArray(b.lines)||b.lines.length>BANK_LINES)fail(400,'One statement can hold up to '+BANK_LINES.toLocaleString('en')+' lines.');
  const lines=b.lines.map((l,i)=>{if(!l||typeof l!=='object')fail(400,'Invalid statement line.');const n='Line '+(i+1)+': ',on=date(l.entry_on,n+'date');if(!on.startsWith(m+'-'))fail(400,n+'the date is outside the statement month.');return {on,amount:amt(l.amount,true),reference:text(l.reference,n+'reference',1,200)}});
  if(opening+lines.reduce((sum,l)=>sum+l.amount,0)!==closing)fail(400,'Opening plus statement movement must equal closing balance.');
  const old=await db.one('SELECT s.*,(SELECT COUNT(*) FROM finance_bank_lines l WHERE l.school_id=s.school_id AND l.statement_id=s.id) AS n FROM finance_bank_statements s WHERE s.id=?',[id]);
  if(old){if(old.school_id===school&&old.created_by===u.id&&old.month===m&&old.opening===opening&&old.closing===closing&&old.reference===reference&&old.n===lines.length)return ok({id,replayed:true});fail(409,'Request identifier was used for different details.')}
  if(await db.one("SELECT 1 FROM finance_bank_status WHERE school_id=? AND month=? AND status<>'void'",[school,m]))fail(409,'This month already has a bank statement. An administrator can void the draft first.');
  await db.batch([{sql:'INSERT INTO finance_bank_statements VALUES(?,?,?,?,?,?,?,?)',args:[id,school,m,opening,closing,reference,u.id,now()]},
   ...(lines.length?[{sql:"INSERT INTO finance_bank_lines SELECT json_extract(value,'$.id'),?,?,json_extract(value,'$.on'),json_extract(value,'$.amount'),json_extract(value,'$.reference') FROM json_each(?) ORDER BY key",args:[school,id,JSON.stringify(lines.map(l=>({id:uuid(),...l})))]}]:[]),audit('finance.bank_statement_created',id)]);
  return ok({id,lines:lines.length},201);
 }
 const suggest=path.match(/^\/api\/finance\/bank\/([^/]+)\/suggestions$/);
 if(suggest&&method==='GET'){
  const s=await source('finance_bank_statements',suggest[1]),only=params.get('line_id')||'',{lines,events}=await bankOpenItems(db,school,s);
  if(only){const line=lines.find(l=>l.id===only);if(!line)fail(404,'This line is already matched.');const fits=events.filter(e=>e.amount===line.amount).sort((a,b)=>bankDays(a.posted_on,line.entry_on)-bankDays(b.posted_on,line.entry_on));return ok({line,candidates:fits.slice(0,200),total:fits.length})}
  const pairs=bankSuggestions(lines,events);
  return ok({suggestions:pairs,open_lines:lines.length,open_entries:events.length,remaining:lines.length-pairs.length});
 }
 const many=path.match(/^\/api\/finance\/bank\/([^/]+)\/matches$/);
 if(many&&method==='POST'){
  const s=await source('finance_bank_statements',many[1]),b=await readBody(),id=key(b.request_id);
  if(!Array.isArray(b.pairs)||!b.pairs.length||b.pairs.length>BANK_LINES)fail(400,'Choose at least one match.');
  const pairs=JSON.stringify(b.pairs.map(p=>({line_id:text(p?.line_id,'Statement line',1,100),event_id:text(p?.event_id,'Journal event',1,250)}))),old=await db.one('SELECT * FROM finance_bank_match_sets WHERE id=?',[id]);
  if(old){if(old.school_id===school&&old.statement_id===s.id&&old.pairs===pairs&&old.matched_by===u.id)return ok({matched:b.pairs.length,replayed:true});fail(409,'Request identifier was used for different details.')}
  await db.batch([{sql:'INSERT INTO finance_bank_match_sets VALUES(?,?,?,?,?,?)',args:[id,school,s.id,pairs,u.id,now()]},audit('finance.bank_lines_matched',id)]);
  return ok({matched:b.pairs.length},201);
 }
 const match=path.match(/^\/api\/finance\/bank\/([^/]+)\/match$/);
 if(match&&method==='POST'){
  const line=await source('finance_bank_lines',match[1]),b=await readBody(),event=text(b.event_id,'Journal event',1,250);
  const old=await db.one('SELECT event_id FROM finance_bank_matches WHERE school_id=? AND line_id=?',[school,line.id]);
  if(old){if(old.event_id===event)return ok({replayed:true});fail(409,'Line is already matched. Void the draft to correct it.');}
  await db.batch([{sql:'INSERT INTO finance_bank_matches VALUES(?,?,?,?,?)',args:[school,line.id,event,u.id,now()]},audit('finance.bank_line_matched',line.id)]);
  return ok({matched:true},201);
 }
 const defer=path.match(/^\/api\/finance\/bank\/([^/]+)\/defer$/);
 if(defer&&method==='POST'){
  const statement=await source('finance_bank_statements',defer[1]),b=await readBody(),event=text(b.event_id,'Ledger event',1,250),reason=text(b.reason,'Timing difference reason',3);
  const entry=await db.one('SELECT * FROM finance_bank_eligible WHERE school_id=? AND statement_id=? AND event_id=?',[school,statement.id,event]);
  if(!entry)fail(404,'Bank event is not eligible.');
  const prior=await db.one('SELECT * FROM finance_bank_deferred WHERE school_id=? AND statement_id=? AND event_id=?',[school,statement.id,event]);
  if(prior){if(prior.reason===reason)return ok({replayed:true});fail(409,'Event is already deferred. Void the draft to change it.');}
  await db.batch([{sql:'INSERT INTO finance_bank_deferred VALUES(?,?,?,?,?,?,?)',args:[school,statement.id,event,entry.amount,reason,u.id,now()]},audit('finance.bank_event_deferred',statement.id)]);
  return ok({deferred:true},201);
 }
 const voidMatch=path.match(/^\/api\/finance\/bank\/([^/]+)\/void$/);
 if(voidMatch&&method==='POST'){
  if(!admin)fail(403,'Only administrators can void an unfinalized statement.');
  const s=await source('finance_bank_statements',voidMatch[1]),b=await readBody(),reason=text(b.reason,'Void reason',3);
  await db.batch([{sql:"INSERT INTO finance_bank_resolutions VALUES(?,?,'void',?,?,?)",args:[school,s.id,u.id,reason,now()]},audit('finance.bank_statement_voided',s.id)]);
  return ok({void:true},201);
 }
 fail(404,'Finance control route not found.');
}

