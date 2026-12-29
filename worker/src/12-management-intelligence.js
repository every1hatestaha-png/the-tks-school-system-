// Read-only, deterministic decision support. No prediction of individual pupils,
// automatic financial postings, external messages, or stored policy changes.
export function managementForecast(history,months){
 const complete=months.map(month=>history.find(r=>r.month===month)||{month,entries:0,cash_events:0,inflow:0,outflow:0});
 const ready=complete.every(r=>r.entries>0&&r.cash_events>0);
 const average=key=>Math.round(complete.reduce((n,r)=>n+r[key],0)/3);
 return {complete,ready,inflow:ready?average('inflow'):null,outflow:ready?average('outflow'):null};
}
async function managementIntelligence({db,u,params,fail,asOf,month,start,through,allowed}){
 const school=u.school_id,admin=u.role==='admin',fin=u.role!=='teacher',academic=u.role!=='accountant';
 const integer=(key,min,max,def)=>{
  const raw=params.get(key);if(raw===null||raw==='')return def;
  if(params.getAll(key).length!==1||!/^\d+$/.test(raw)||!Number.isSafeInteger(Number(raw))||Number(raw)<min||Number(raw)>max)fail(400,'Invalid '+key.replaceAll('_',' ')+'.');
  return Number(raw);
 };
 const rules={};
 if(fin){rules.overdue_days=integer('overdue_days',1,365,30);rules.approval_days=integer('approval_days',1,90,3);rules.expense_budget=integer('expense_budget',0,1e12,null)}
 if(academic)rules.attendance_threshold=integer('attendance_threshold',1,100,90);
 const metrics=[],sections=[],alerts=[],metric=(label,value,unit,scope)=>metrics.push({label,value,unit,scope}),section=(title,scope,columns,rows,units)=>sections.push({title,scope,columns,rows,units}),alert=(label,count,module)=>alerts.push({label,count,module});
 const snapshot='Current snapshot · '+asOf,period=start+' to '+through;
 const monthAt=(base,offset)=>new Date(Date.UTC(+base.slice(0,4),+base.slice(5,7)-1+offset,1)).toISOString().slice(0,7);
 if(fin){
  const current=asOf.slice(0,7),months=[-3,-2,-1].map(n=>monthAt(current,n)),next=monthAt(current,1);
  const history=await db.all(`SELECT substr(posted_on,1,7) AS month,COUNT(*) AS entries,
   COUNT(CASE WHEN (debit_account IN('cash','bank'))<>(credit_account IN('cash','bank')) THEN 1 END) AS cash_events,
   SUM(CASE WHEN debit_account IN('cash','bank') AND credit_account NOT IN('cash','bank') THEN amount ELSE 0 END) AS inflow,
   SUM(CASE WHEN credit_account IN('cash','bank') AND debit_account NOT IN('cash','bank') THEN amount ELSE 0 END) AS outflow
   FROM finance_journal WHERE school_id=? AND posted_on>=? AND posted_on<? GROUP BY substr(posted_on,1,7) ORDER BY month`,[school,months[0]+'-01',current+'-01']);
  const f=managementForecast(history,months);
  metric('Next-month net cash scenario',f.ready?f.inflow-f.outflow:null,'PKR',next+' · three completed calendar months; not a cash balance or guarantee');
  section('Cash movement history','External cash/bank movements only; internal transfers excluded. Zero activity does not establish complete records.',['Month','Journal entries','Cash events','Inflows','Outflows','Net movement'],f.complete.map(r=>[r.month,r.entries,r.cash_events,r.inflow,r.outflow,r.inflow-r.outflow]),['text','count','count','PKR','PKR','PKR']);
  section('Next-month cash scenario',next+' · simple average of the preceding three completed months. '+(f.ready?'Historical activity exists in each month; completeness, seasonality and future obligations are unverified.':'Unavailable: each of the three months needs recorded external cash activity. No missing month is treated as a zero observation.'),['Measure','PKR'],[['Average inflows',f.inflow],['Average outflows',f.outflow],['Net movement',f.ready?f.inflow-f.outflow:null]],['text','PKR']);
  const [expense]=await db.all(`SELECT COALESCE(SUM((CASE WHEN debit_account IN('salary','rent','utilities','supplies','maintenance','other-expense') THEN amount ELSE 0 END)-(CASE WHEN credit_account IN('salary','rent','utilities','supplies','maintenance','other-expense') THEN amount ELSE 0 END)),0) AS amount FROM finance_journal WHERE school_id=? AND posted_on BETWEEN ? AND ?`,[school,start,through]);
  const b=rules.expense_budget,remaining=b===null?null:b-expense.amount;
  metric('Posted net expense',expense.amount,'PKR',period+' · accrual ledger');
  section('Expense budget comparison',period+' · reviewer-entered comparison only, not a saved or approved budget. Current period actuals may be incomplete.',['Measure','Value'],[['Budget (PKR)',b],['Posted net expense (PKR)',expense.amount],['Remaining / overspend (PKR)',remaining],['Utilisation (%)',b>0?Math.round(expense.amount/b*1000)/10:null]],['text','number']);
  if(b!==null&&remaining<0)alert('Expense comparison exceeds entered budget',1,'Finance');
  const age=await db.all(`WITH events AS (
   SELECT challan_id,SUM(amount) AS settled FROM finance_bill_events WHERE school_id=? AND event_on<=? GROUP BY challan_id
  ), due AS (
   SELECT c.gross-c.concession-COALESCE(e.settled,0) AS balance,CAST(julianday(?)-julianday(c.due_date) AS INTEGER) AS days
   FROM challans c LEFT JOIN events e ON e.challan_id=c.id WHERE c.school_id=? AND c.month<=? AND c.due_date<?
  ) SELECT CASE WHEN days<=30 THEN 1 WHEN days<=60 THEN 2 WHEN days<=90 THEN 3 ELSE 4 END AS bucket,
   COUNT(*) AS invoices,SUM(balance) AS amount,COUNT(CASE WHEN days>=? THEN 1 END) AS flagged
   FROM due WHERE balance>0 GROUP BY bucket`,[school,asOf,asOf,school,current,asOf,rules.overdue_days]);
  const overdue=age.reduce((n,r)=>n+r.amount,0);
  metric('Overdue invoice balances',overdue,'PKR',snapshot+' · net of dated adjustments, settlements and refunds');
  section('Overdue fee aging',snapshot+' · strictly past due; only positive balances; no identities.',['Days past due','Invoices','Balance'],['1–30','31–60','61–90','91+'].map((label,i)=>{const r=age.find(a=>a.bucket===i+1);return [label,r?.invoices||0,r?.amount||0]}),['text','count','PKR']);
  alert('Invoices at least '+rules.overdue_days+' days overdue',age.reduce((n,r)=>n+r.flagged,0),'Fees');
  // UTC timestamps (ISO), converted to Pakistan calendar date; date-only historic
  // values retain their date. Count calendar days rather than elapsed hours.
  const queueSql=(source,where)=>`SELECT COUNT(*) AS pending,COUNT(CASE WHEN julianday(?)-julianday(date(created_at,'+5 hours'))>=? THEN 1 END) AS aged FROM ${source} WHERE school_id=? AND ${where}`;
  const queues=[['Finance','Finance','finance_approval_requests r',"NOT EXISTS(SELECT 1 FROM finance_approval_decisions d WHERE d.school_id=r.school_id AND d.request_id=r.id)"],['Inventory','Inventory','inv_request_status',"status='pending'"]];
  if(admin)queues.push(['Staff leave','HR','hr_leave_status',"status='pending'"],['Message publication','Comms','comm_message_status',"status='pending'"]);
  const rows=[];
  for(const [label,module,source,where] of queues){
   const [q]=await db.all(queueSql(source,where),[asOf,rules.approval_days,school]);
   rows.push([label,q.pending,q.aged]);alert(label+' approvals waiting at least '+rules.approval_days+' days',q.aged,module);
  }
  section('Approval reminders',snapshot+' · calendar days in Pakistan; pending only. No automatic approvals or messages.',['Queue','Pending','At threshold'],rows,['text','count','count']);
  const [ops]=await db.all("SELECT COUNT(*) AS low FROM inv_stock_state WHERE school_id=? AND on_hand<=reorder_level",[school]);
  alert('Stock items at or below reorder level',ops.low,'Inventory');
  if(admin){const [o]=await db.all("SELECT COUNT(*) AS n FROM comm_case_status WHERE school_id=? AND status='open'",[school]);alert('Open support cases',o.n,'Comms')}
 }
 if(academic){
  const attendance=await db.all(`SELECT c.grade||' · '||c.section AS label,COUNT(a.student_id) AS marked,
   SUM(CASE WHEN a.status IN('Present','Late') THEN 1 ELSE 0 END) AS present
   FROM classes c LEFT JOIN students s ON s.school_id=c.school_id AND s.class_id=c.id AND s.status='active'
   LEFT JOIN attendance a ON a.school_id=s.school_id AND a.student_id=s.id AND a.day BETWEEN ? AND ?
   WHERE c.school_id=? AND (?=1 OR EXISTS(SELECT 1 FROM teacher_classes t WHERE t.school_id=c.school_id AND t.class_id=c.id AND t.user_id=?))
   GROUP BY c.id ORDER BY c.grade,c.section`,[start,through,school,+admin,u.id]);
  const rows=attendance.map(r=>{const enough=r.marked>=10,rate=enough?Math.round(r.present/r.marked*1000)/10:null;return [r.label,r.marked,rate,enough?(r.present*100<rules.attendance_threshold*r.marked?'Review':'Within threshold'):'Insufficient marks']});
  const flagged=rows.filter(r=>r[3]==='Review').length;
  metric('Classes flagged for attendance review',flagged,'count',period+' · minimum 10 recorded marks; no individual scoring');
  section('Attendance exceptions',period+' · active roster in currently accessible classes; present or late / all marked statuses. Missing marks are excluded; not a completeness measure.',['Class','Recorded marks','Present or late (%)','Review status'],rows,['text','count','percent','text']);
  alert('Classes below '+rules.attendance_threshold+'% recorded attendance',flagged,'Attendance');
 }
 section('Applied review settings','Temporary report inputs only. No institutional policy or saved budget is changed.',['Setting','Value'],Object.entries(rules).map(([key,val])=>[key.replaceAll('_',' '),val]),['text','number']);
 return {status:200,data:{tab:'intelligence',tabs:allowed,month,as_of:asOf,from:start,through,scope:admin?'School-wide aggregates':academic?'Currently assigned classes only':'Finance and inventory aggregates',metrics,sections,alerts,rules}};
}

