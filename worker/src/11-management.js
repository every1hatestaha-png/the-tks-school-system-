// Read-only operational reporting. Every query is scoped by the authenticated school;
// teachers see assigned classes only; finance staff never receive HR/academic aggregates.
export async function managementApi({db,u,path,method,params,fail}){
 if(path!=='/api/management')return null;
 const allowed={admin:['overview','academics','finance','operations','intelligence'],teacher:['academics','intelligence'],accountant:['finance','operations','intelligence']}[u.role];
 if(!allowed)fail(403,'Management reporting is unavailable for your role.');
 if(method!=='GET')fail(405,'Management reporting is read only.');
 const asOf=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Karachi'}),month=params.get('month')||asOf.slice(0,7),tab=params.get('tab')||allowed[0];
 if(!allowed.includes(tab))fail(403,'This reporting area is unavailable for your role.');
 if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)||month>asOf.slice(0,7))fail(400,'Choose a valid reporting month no later than the current month.');
 const start=month+'-01',last=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).toISOString().slice(0,10),through=last<asOf?last:asOf;
 if(tab==='intelligence')return managementIntelligence({db,u,params,fail,asOf,month,start,through,allowed});
 const school=u.school_id,admin=u.role==='admin',metrics=[],sections=[],alerts=[];
 const metric=(label,value,unit,scope)=>metrics.push({label,value,unit,scope});
 const section=(title,scope,columns,rows,units=[])=>sections.push({title,scope,columns,rows,units});
 const alert=(label,count,module)=>alerts.push({label,count,module});
 const sum=(rows,key)=>rows.reduce((n,r)=>n+Number(r[key]||0),0),pct=(n,d)=>d?Math.round(n/d*1000)/10:null;
 const current='Current snapshot · '+asOf,period=start+' to '+through;
 async function academic(){
  const result=await db.all(`WITH scope AS (
   SELECT c.id,c.grade||' · '||c.section AS label,c.capacity FROM classes c
   WHERE c.school_id=? AND (?=1 OR EXISTS(SELECT 1 FROM teacher_classes t WHERE t.school_id=c.school_id AND t.class_id=c.id AND t.user_id=?))
  ), roster AS (
   SELECT c.id,c.label,c.capacity,COUNT(s.id) AS enrolled,
     EXISTS(SELECT 1 FROM teacher_classes t JOIN users v ON v.school_id=t.school_id AND v.id=t.user_id WHERE t.school_id=? AND t.class_id=c.id AND v.active=1 AND v.role='teacher') AS assigned
   FROM scope c LEFT JOIN students s ON s.school_id=? AND s.class_id=c.id AND s.status='active' GROUP BY c.id
  ), days AS (
   SELECT a.day,COUNT(*) AS marked,SUM(a.status='Present') AS present,SUM(a.status='Late') AS late,SUM(a.status='Absent') AS absent,SUM(a.status='Leave') AS leave
   FROM attendance a JOIN students s ON s.school_id=a.school_id AND s.id=a.student_id JOIN scope c ON c.id=s.class_id
   WHERE a.school_id=? AND a.day BETWEEN ? AND ? AND (?=1 OR s.status='active') GROUP BY a.day
  ), exam_counts AS (
   SELECT c.label,COUNT(DISTINCT e.id) AS exams,COUNT(DISTINCT CASE WHEN e.published=0 THEN e.id END) AS drafts,
    COUNT(DISTINCT CASE WHEN e.published=1 THEN e.id END) AS published,
    COUNT(m.student_id) AS marks,COALESCE(SUM(m.obtained),0) AS earned,COALESCE(SUM(CASE WHEN m.student_id IS NOT NULL THEN sub.total ELSE 0 END),0) AS possible
   FROM scope c JOIN exams e ON e.school_id=? AND e.class_id=c.id AND e.date BETWEEN ? AND ?
   LEFT JOIN exam_subjects sub ON e.published=1 AND sub.school_id=e.school_id AND sub.exam_id=e.id
   LEFT JOIN marks_current m ON m.school_id=sub.school_id AND m.subject_id=sub.id
   GROUP BY c.id
  ) SELECT 'class' AS type,json_object('label',label,'capacity',capacity,'enrolled',enrolled,'assigned',assigned) AS payload FROM roster
  UNION ALL SELECT 'day',json_object('day',day,'marked',marked,'present',present,'late',late,'absent',absent,'leave',leave) FROM days
  UNION ALL SELECT 'exam',json_object('label',label,'exams',exams,'drafts',drafts,'published',published,'marks',marks,'earned',earned,'possible',possible) FROM exam_counts`,[school,+admin,u.id,school,school,school,start,through,+admin,school,start,through]);
  const rows=type=>result.filter(x=>x.type===type).map(x=>JSON.parse(x.payload)),roster=rows('class').sort((a,b)=>a.label.localeCompare(b.label,undefined,{numeric:true})),days=rows('day').sort((a,b)=>a.day.localeCompare(b.day)),exams=rows('exam').sort((a,b)=>a.label.localeCompare(b.label,undefined,{numeric:true}));
  const marked=sum(days,'marked'),present=sum(days,'present')+sum(days,'late');
  metric('Active enrolment',sum(roster,'enrolled'),'count',current);
  metric('Recorded attendance',pct(present,marked),'percent',period+' · present or late / marked records');
  metric('Published exams',sum(exams,'published'),'count',period);
  metric('Published marks percentage',pct(sum(exams,'earned'),sum(exams,'possible')),'percent',period+' · earned / maximum of recorded marks');
  section('Class capacity',current+' · current enrolment',['Class','Active enrolment','Capacity','Utilisation (%)'],roster.map(r=>[r.label,r.enrolled,r.capacity,pct(r.enrolled,r.capacity)]),['text','count','count','percent']);
  section('Daily attendance',period+' · '+(admin?'all recorded statuses':'active students in currently assigned classes')+'; missing marks are not counted. Not an attendance-completeness measure.',['Date','Present','Late','Absent','Leave','Marked','Present or late (%)'],days.map(r=>[r.day,r.present,r.late,r.absent,r.leave,r.marked,pct(r.present+r.late,r.marked)]),['text','count','count','count','count','count','percent']);
  section('Exam publication and attainment',period+' · published marks only; weighted by subject maximum, not a pass rate.',['Class','Published','Drafts','Recorded marks','Earned points','Maximum points','Weighted (%)'],exams.map(r=>[r.label,r.published,r.drafts,r.marks,r.earned,r.possible,pct(r.earned,r.possible)]),['text','count','count','count','count','count','percent']);
  if(admin)alert('Classes without an active assigned teacher',roster.filter(r=>!r.assigned).length,'Teachers');
  alert('Classes above capacity',roster.filter(r=>r.enrolled>r.capacity).length,'Classes');
  alert('Unpublished exams in period',sum(exams,'drafts'),'Exams');
 }
 async function finances(){
  const base=await financeBase(db,school,month),held=(k,sign=1)=>sign*(base.accounts[k]||0);
  // All financial numbers in one SQLite statement, so invoice and ledger measures agree to the same read snapshot.
  const result=await db.all(`WITH payment AS (
    SELECT challan_id,SUM(amount) AS paid FROM finance_invoice_payment_events WHERE school_id=? AND paid_on<=? GROUP BY challan_id
   ), invoice AS (
    SELECT c.month,c.due_date,c.gross,c.net_total,COALESCE(p.paid,0) AS paid,c.net_total-COALESCE(p.paid,0) AS outstanding
    FROM finance_invoice_totals c LEFT JOIN payment p ON p.challan_id=c.id WHERE c.school_id=? AND c.month<=?
   ), journal AS (
    SELECT posted_on,debit_account AS d,credit_account AS c,amount FROM finance_journal WHERE school_id=? AND posted_on>? AND posted_on<=?
   ), financial AS (
    SELECT COALESCE(SUM(CASE WHEN posted_on BETWEEN ? AND ? THEN (CASE WHEN c IN('fee-income','concessions','other-income') THEN amount ELSE 0 END)-(CASE WHEN d IN('fee-income','concessions','other-income') THEN amount ELSE 0 END) ELSE 0 END),0) AS income,
     COALESCE(SUM(CASE WHEN posted_on BETWEEN ? AND ? THEN (CASE WHEN d IN('salary','rent','utilities','supplies','maintenance','other-expense') THEN amount ELSE 0 END)-(CASE WHEN c IN('salary','rent','utilities','supplies','maintenance','other-expense') THEN amount ELSE 0 END) ELSE 0 END),0) AS expense,
     COALESCE(SUM(CASE WHEN posted_on BETWEEN ? AND ? AND d IN('cash','bank') AND c NOT IN('cash','bank') THEN amount ELSE 0 END),0) AS cash_in,
     COALESCE(SUM(CASE WHEN posted_on BETWEEN ? AND ? AND c IN('cash','bank') AND d NOT IN('cash','bank') THEN amount ELSE 0 END),0) AS cash_out,
     COALESCE(SUM((CASE WHEN d='cash' THEN amount ELSE 0 END)-(CASE WHEN c='cash' THEN amount ELSE 0 END)),0) AS cash,
     COALESCE(SUM((CASE WHEN d='bank' THEN amount ELSE 0 END)-(CASE WHEN c='bank' THEN amount ELSE 0 END)),0) AS bank,
     COALESCE(SUM((CASE WHEN d='clearing' THEN amount ELSE 0 END)-(CASE WHEN c='clearing' THEN amount ELSE 0 END)),0) AS clearing,
     COALESCE(SUM((CASE WHEN d='receivable' THEN amount ELSE 0 END)-(CASE WHEN c='receivable' THEN amount ELSE 0 END)),0) AS receivable,
     COALESCE(SUM((CASE WHEN c='trade-payable' THEN amount ELSE 0 END)-(CASE WHEN d='trade-payable' THEN amount ELSE 0 END)),0) AS supplier,
     COALESCE(SUM((CASE WHEN c='salary-payable' THEN amount ELSE 0 END)-(CASE WHEN d='salary-payable' THEN amount ELSE 0 END)),0) AS salary,
     COALESCE(SUM((CASE WHEN c='advances' THEN amount ELSE 0 END)-(CASE WHEN d='advances' THEN amount ELSE 0 END)),0) AS advances,
     COUNT(CASE WHEN posted_on BETWEEN ? AND ? THEN 1 END) AS entries FROM journal
   ), bill AS (
    SELECT COUNT(*) AS invoices,COALESCE(SUM(gross),0) AS gross,COALESCE(SUM(net_total),0) AS net,COALESCE(SUM(paid),0) AS paid,COALESCE(SUM(outstanding),0) AS due,
    COUNT(CASE WHEN outstanding>0 THEN 1 END) AS unpaid,COALESCE(SUM(CASE WHEN due_date<? AND outstanding>0 THEN outstanding ELSE 0 END),0) AS overdue FROM invoice WHERE month=?
   ), outstanding AS (
    SELECT COALESCE(SUM(outstanding),0) AS total,COALESCE(SUM(CASE WHEN due_date<? AND outstanding>0 THEN outstanding ELSE 0 END),0) AS overdue,
     COUNT(CASE WHEN outstanding>0 AND due_date<? THEN 1 END) AS late,COUNT(CASE WHEN outstanding<0 THEN 1 END) AS overpaid FROM invoice
   ) SELECT 'finance' AS type,json_object('income',income,'expense',expense,'cash_in',cash_in,'cash_out',cash_out,'cash',cash,'bank',bank,'clearing',clearing,'receivable',receivable,'supplier',supplier,'salary',salary,'advances',advances,'entries',entries) AS payload FROM financial
   UNION ALL SELECT 'billing',json_object('invoices',invoices,'gross',gross,'net',net,'paid',paid,'due',due,'unpaid',unpaid,'overdue',overdue) FROM bill
   UNION ALL SELECT 'outstanding',json_object('total',total,'overdue',overdue,'late',late,'overpaid',overpaid) FROM outstanding
   UNION ALL SELECT 'controls',json_object('pending',(SELECT COUNT(*) FROM finance_approval_requests r WHERE r.school_id=? AND NOT EXISTS(SELECT 1 FROM finance_approval_decisions d WHERE d.school_id=r.school_id AND d.request_id=r.id)))`,[school,asOf,school,asOf.slice(0,7),school,base.after,asOf,start,through,start,through,start,through,start,through,start,through,asOf,month,asOf,asOf,school]);
  const r=Object.fromEntries(result.map(x=>[x.type,JSON.parse(x.payload)])),f=r.finance,b=r.billing,o=r.outstanding;
  r.controls.violations=(await db.one('WITH '+overpaidSql+' SELECT n FROM overpaid',[school,(await financeBase(db,school,asOf.slice(0,7))).after,'9999-12-31'])).n;
  for(const k of ['cash','bank','clearing','receivable'])f[k]+=held(k);f.supplier+=held('trade-payable',-1);f.salary+=held('salary-payable',-1);f.advances+=held('advances',-1);
  metric('Net income',f.income,'PKR',period+' · accrual ledger');
  metric('Net expenses',f.expense,'PKR',period+' · accrual ledger');
  metric('Operating surplus / deficit',f.income-f.expense,'PKR',period+' · income less expenses');
  metric('Overdue fees',o.overdue,'PKR',current+' · all billing months through today');
  section('Selected billing month',month+' invoices · balances '+current+'; includes credit notes, debit notes, refunds and applied advances.',['Metric','Amount / count'],[['Invoices',b.invoices],['Gross billed (PKR)',b.gross],['Net billed (PKR)',b.net],['Net invoice settlements (PKR)',b.paid],['Outstanding (PKR)',b.due],['Overdue portion (PKR)',b.overdue],['Invoices with remaining balance',b.unpaid]],['text','number']);
  section('Posted activity',period+' · combined cash and bank movement excludes cash-to-bank transfers; settlement is not necessarily cash.',['Metric','Value'],[['Net income (PKR)',f.income],['Net expenses (PKR)',f.expense],['Surplus / deficit (PKR)',f.income-f.expense],['Cash/bank inflows (PKR)',f.cash_in],['Cash/bank outflows (PKR)',f.cash_out],['Net cash/bank movement (PKR)',f.cash_in-f.cash_out],['Journal entries',f.entries]],['text','number']);
  section('Current balances',current+' · ledger and invoice subledger; not a replacement for the finance reconciliation report.',['Metric','PKR'],[['Cash on hand',f.cash],['Bank',f.bank],['Receipts clearing',f.clearing],['Fee receivables (ledger)',f.receivable],['Fee outstanding (invoices)',o.total],['Overdue invoice balances',o.overdue],['Supplier payables',f.supplier],['Salary payables',f.salary],['Student advances liability',f.advances]],['text','PKR']);
  alert('Finance requests awaiting decision',r.controls.pending,'Finance');
  alert('Overdue invoices',o.late,'Fees');
  alert('Invoices with negative remaining balance',o.overpaid,'Finance');
  alert('Historical invoice settlement violations',r.controls.violations,'Finance');
  alert('Receivable ledger / invoice discrepancy',f.receivable===o.total?0:1,'Finance');
 }
 async function operations(){
  const result=await db.all(`SELECT 'assets' AS type,json_object('state',state,'n',COUNT(*)) AS payload FROM inv_asset_state WHERE school_id=? GROUP BY state
   UNION ALL SELECT 'stock',json_object('total',COUNT(*),'low',COUNT(CASE WHEN on_hand<=reorder_level THEN 1 END),'negative',COUNT(CASE WHEN on_hand<0 THEN 1 END)) FROM inv_stock_state WHERE school_id=?
   UNION ALL SELECT 'inventory',json_object('pending',(SELECT COUNT(*) FROM inv_request_status WHERE school_id=? AND status='pending'),'allocated_exceptions',(SELECT COUNT(*) FROM inv_bill_capacity WHERE school_id=? AND allocated>net_amount))
   UNION ALL SELECT 'movements',json_object('kind',kind,'n',COUNT(*)) FROM inv_approved WHERE school_id=? AND event_on BETWEEN ? AND ? GROUP BY kind
   `,[school,school,school,school,school,start,through]);
  // D1 enforces a smaller compound SELECT term limit than local SQLite. Keep each
  // statement below that limit and do not query HR or communications for accountants.
  if(admin)result.push(...await db.all(`SELECT 'hr' AS type,json_object('active',COUNT(CASE WHEN status='active' THEN 1 END),'inactive',COUNT(CASE WHEN status='inactive' THEN 1 END)) AS payload FROM staff_profiles WHERE school_id=?
   UNION ALL SELECT 'staff_attendance',json_object('status',status,'n',COUNT(*)) FROM hr_attendance_current WHERE school_id=? AND day BETWEEN ? AND ? GROUP BY status
   UNION ALL SELECT 'queues',json_object('leave',(SELECT COUNT(*) FROM hr_leave_status WHERE school_id=? AND status='pending'),'messages',(SELECT COUNT(*) FROM comm_message_status WHERE school_id=? AND status='pending'),'cases',(SELECT COUNT(*) FROM comm_case_status WHERE school_id=? AND status='open'))`,[school,school,start,through,school,school,school]));
  const rows=type=>result.filter(x=>x.type===type).map(x=>JSON.parse(x.payload)),assets=rows('assets'),stock=rows('stock')[0],inventory=rows('inventory')[0],movements=rows('movements');
  metric('Registered assets',sum(assets,'n'),'count',current+' · includes retired assets');
  metric('Stock items at/below reorder level',stock.low,'count',current);
  metric('Inventory approval queue',inventory.pending,'count',current);
  section('Asset condition',current,['Condition','Assets'],['active','damaged','maintenance','lost','retired'].map(s=>[s,assets.find(a=>a.state===s)?.n||0]),['text','count']);
  section('Stock and inventory activity',current+' · stock quantities are not summed across different units.',['Metric','Count'],[['Stock catalogue items',stock.total],['At/below reorder level',stock.low],['Pending approvals',inventory.pending]],['text','count']);
  section('Approved inventory movements',period+' · event dates, not approval dates.',['Movement','Count'],movements.map(r=>[r.kind.replaceAll('_',' '),r.n]),['text','count']);
  alert('Stock items at/below reorder level',stock.low,'Inventory');
  alert('Assets damaged, lost or in maintenance',sum(assets.filter(r=>['damaged','lost','maintenance'].includes(r.state)),'n'),'Inventory');
  alert('Inventory requests awaiting decision',inventory.pending,'Inventory');
  alert('Inventory stock or allocation exceptions',stock.negative+inventory.allocated_exceptions,'Inventory');
  if(admin){
   const hr=rows('hr')[0],attendance=rows('staff_attendance'),q=rows('queues')[0],marked=sum(attendance,'n');
   metric('Active staff',hr.active,'count',current);
   section('Workforce and communications',current,['Metric','Count'],[['Active staff',hr.active],['Inactive staff',hr.inactive],['Pending leave requests',q.leave],['Pending message publication',q.messages],['Open support cases',q.cases]],['text','count']);
   section('Staff attendance',period+' · recorded staff statuses only; approved leave is managed separately.',['Status','Records'],['Present','Late','Absent'].map(s=>[s,attendance.find(a=>a.status===s)?.n||0]).concat([['Total marked',marked]]),['text','count']);
   alert('Leave requests awaiting decision',q.leave,'HR');alert('Messages awaiting publication',q.messages,'Comms');alert('Open support cases',q.cases,'Comms');
  }
 }
 // Sequential collection intentionally preserves stable, meaningful section ordering. No background jobs or storage copies.
 if(tab==='overview'||tab==='academics')await academic();
 if(tab==='overview'||tab==='finance')await finances();
 if(tab==='overview'||tab==='operations')await operations();
 return {status:200,data:{tab,tabs:allowed,month,as_of:asOf,from:start,through,scope:admin?'School-wide aggregates':u.role==='teacher'?'Currently assigned classes only':'Finance and inventory aggregates',metrics,sections,alerts}};
}

