// The plain screens: home, requests, salaries, expenses and activity.
// Amounts are posted through the same approval tables as before, so the ledger, the month close and the log stay complete.
const PAID_WITH_LIST='Covered by the approved salary';
const simpleAccounts={rent:'Rent',utilities:'Bills',supplies:'Supplies',maintenance:'Repairs','other-expense':'Other',equipment:'Equipment','other-assets':'Other assets',salary:'Salary'};
const simpleWorkflows={salary_accrue:'Salary',supplier_bill:'Supplier bill',obligation_pay:'Payment of a bill or salary',obligation_credit:'Reduce what is owed',obligation_debit:'Increase what is owed',advance_receive:'Advance from a student',advance_apply:'Use a student advance',advance_refund:'Return a student advance',fee_refund:'Return part of a fee'};
const rupees=n=>'Rs. '+Number(n).toLocaleString('en-US');
const simpleMonth=m=>new Date(m+'-01T00:00:00Z').toLocaleDateString('en-GB',{month:'long',year:'numeric',timeZone:'UTC'});
const financeRequestSql=`SELECT r.id,r.kind,r.payload,r.created_by,r.created_at,m.name AS maker,COALESCE(d.decision,'pending') AS status,d.reason AS answer,d.decided_by,d.decided_at,c.name AS checker,
 CASE WHEN r.kind='receipt_reverse' OR json_extract(r.payload,'$.workflow')='fee_refund' THEN (SELECT json_object('amount',p.amount,'text','Receipt '||p.receipt_no||', '||s.name||', '||p.method||' on '||p.paid_on) FROM payments p JOIN challans h ON h.school_id=p.school_id AND h.id=p.challan_id JOIN students s ON s.school_id=h.school_id AND s.id=h.student_id WHERE p.school_id=r.school_id AND p.id=json_extract(r.payload,'$.target_id'))
  WHEN r.kind='voucher_reverse' THEN (SELECT json_object('amount',v.amount,'text',v.description||', '||v.posted_on) FROM finance_vouchers v WHERE v.school_id=r.school_id AND v.id=json_extract(r.payload,'$.target_id'))
  WHEN r.kind IN('fee_credit','fee_debit') THEN (SELECT json_object('text',s.name||', challan '||h.number||' for '||h.month) FROM challans h JOIN students s ON s.school_id=h.school_id AND s.id=h.student_id WHERE h.school_id=r.school_id AND h.id=json_extract(r.payload,'$.target_id'))
  WHEN json_extract(r.payload,'$.workflow')='salary_accrue' THEN (SELECT json_object('text',f.name||', '||f.designation) FROM staff_profiles f WHERE f.school_id=r.school_id AND f.id=json_extract(r.payload,'$.target_id'))
  WHEN json_extract(r.payload,'$.workflow')='supplier_bill' THEN (SELECT json_object('text',f.name) FROM finance_suppliers f WHERE f.school_id=r.school_id AND f.id=json_extract(r.payload,'$.target_id'))
  WHEN json_extract(r.payload,'$.workflow') LIKE 'obligation_%' THEN (SELECT json_object('text',b.party_name,'salary',b.kind='salary_accrue') FROM finance_obligation_balances b WHERE b.school_id=r.school_id AND b.id=json_extract(r.payload,'$.target_id'))
  WHEN json_extract(r.payload,'$.workflow')='advance_receive' THEN (SELECT json_object('text',s.name) FROM students s WHERE s.school_id=r.school_id AND s.id=json_extract(r.payload,'$.target_id'))
  WHEN json_extract(r.payload,'$.workflow') LIKE 'advance_%' THEN (SELECT json_object('text',b.student_name) FROM finance_advance_balances b WHERE b.school_id=r.school_id AND b.id=json_extract(r.payload,'$.target_id')) END AS about
 FROM finance_approval_requests r JOIN users m ON m.id=r.created_by LEFT JOIN finance_approval_decisions d ON d.school_id=r.school_id AND d.request_id=r.id LEFT JOIN users c ON c.id=d.decided_by WHERE r.school_id=?`;
function describeFinance(r){
 const p=JSON.parse(r.payload),a=r.about?JSON.parse(r.about):{},from=x=>x==='bank'?'from the bank':x==='cash'?'from cash':'';let title='Accounts entry',amount=p.amount??a.amount??null,parts=[a.text];
 if(r.kind==='voucher'&&p.workflow){title=a.salary&&p.workflow==='obligation_pay'?'Pay a salary':simpleWorkflows[p.workflow]||title;if(['obligation_pay','advance_refund','fee_refund'].includes(p.workflow))parts.push(from(p.account));if(p.workflow==='salary_accrue')parts.push(simpleMonth(p.period));parts.push(p.reason)}
 else if(r.kind==='voucher'){if(simpleAccounts[p.debit_account]&&['cash','bank'].includes(p.credit_account)){title=p.debit_account==='salary'?'Salary advance':'Expense';parts=[p.description,(p.debit_account==='salary'?'':simpleAccounts[p.debit_account]+', ')+'paid '+from(p.credit_account)]}else parts=[p.description,'From '+p.credit_account+' to '+p.debit_account]}
 else{title={receipt_reverse:'Cancel a fee receipt',voucher_reverse:'Cancel an expense or entry',fee_credit:'Reduce a challan',fee_debit:'Increase a challan',period_close:'Close '+(p.month?simpleMonth(p.month):'a month'),bank_finalize:'Finish the bank month'}[r.kind]||title;parts.push(p.reason)}
 return {title,amount,detail:parts.filter(Boolean).join('. ')};
}
/** @param {{db:any,u:any,path:string,method:string,params:URLSearchParams,readBody:()=>Promise<any>,fail:any,uuid:()=>string,now:()=>string}} input */
async function simpleApi({db,u,path,method,params,readBody,fail,uuid,now}){
 if(!['/api/home','/api/requests','/api/activity','/api/expenses'].includes(path)&&path!=='/api/salaries'&&!path.startsWith('/api/salaries/'))return null;
 if(!['admin','accountant'].includes(u.role))fail(403,'This page is for the school office.');
 const school=u.school_id,money=moneyAdmin(u),alone=money&&soleAdmin(u),ok=(data,status=200)=>({status,data}),today=currentDay(),current=today.slice(0,7),op=(sql,...args)=>({sql,args});
 const audit=(event,id)=>op('INSERT INTO audit VALUES(?,?,?,?,?,?)',uuid(),school,u.id,event,id,now());
 const month=v=>{if(typeof v!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(v)||v>current)fail(400,'Choose this month or an earlier one.');return v};
 const whole=(v,label,max=10000000)=>{if(!Number.isSafeInteger(v)||v<0||v>max)fail(400,label+' must be a whole number.');return v};
 const key=v=>{if(typeof v!=='string'||!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v))fail(400,'A unique request ID is required.');return v.toLowerCase()};
 const waitingCount=async()=>(await db.one(`SELECT (SELECT COUNT(*) FROM finance_approval_requests r WHERE r.school_id=?1 AND NOT EXISTS(SELECT 1 FROM finance_approval_decisions d WHERE d.school_id=r.school_id AND d.request_id=r.id))
  +(SELECT COUNT(*) FROM control_status WHERE school_id=?1 AND status='pending')+(SELECT COUNT(*) FROM fee_plan_subjects WHERE school_id=?1 AND status='pending')+(SELECT COUNT(*) FROM salary_sheet_status WHERE school_id=?1 AND status='pending')
  +(SELECT COUNT(*) FROM finance_cash_status WHERE school_id=?1 AND status='submitted') AS n`,[school])).n;

 async function requests(){
  const list=async(sql,args=[])=>{const [open,done]=await Promise.all([db.all(sql+" AND status='pending' ORDER BY created_at LIMIT 200",[school,...args]),db.all(sql+" AND status<>'pending' ORDER BY decided_at DESC LIMIT 12",[school,...args])]);return [...open,...done]};
  const [finance,controls,plans,sheets,cash]=await Promise.all([
   list('SELECT * FROM ('+financeRequestSql+" AND NOT EXISTS(SELECT 1 FROM salary_lines l WHERE l.id=r.id) AND COALESCE(d.reason,'')<>'"+PAID_WITH_LIST+"') WHERE 1=1"),
   list(`SELECT * FROM (SELECT r.id,r.kind,r.old_value,r.new_value,r.reason,r.status,r.created_by,r.created_at,r.decision_reason AS answer,r.decided_by,r.decided_at,m.name AS maker,c.name AS checker,
     CASE r.kind WHEN 'student_concession' THEN (SELECT s.name||', '||k.grade||' '||k.section FROM students s JOIN classes k ON k.school_id=s.school_id AND k.id=s.class_id WHERE s.school_id=r.school_id AND s.id=r.target_id)
      WHEN 'class_fee' THEN (SELECT k.grade||' '||k.section FROM classes k WHERE k.school_id=r.school_id AND k.id=r.target_id)
      WHEN 'account_create' THEN json_extract(r.subject,'$.name')||', '||json_extract(r.subject,'$.role')||', '||json_extract(r.subject,'$.email')
      ELSE (SELECT t.name||', '||t.role||', '||t.email FROM users t WHERE t.school_id=r.school_id AND t.id=r.target_id) END AS about
     FROM control_status r JOIN users m ON m.id=r.created_by LEFT JOIN users c ON c.id=r.decided_by WHERE r.school_id=?) WHERE 1=1`),
   list(`SELECT * FROM (SELECT x.id,x.kind,x.status,x.created_by,COALESCE(t.created_at,p.created_at) AS created_at,d.reason AS answer,d.decided_by,d.decided_at,m.name AS maker,c.name AS checker,p.head_name,p.amount,p.audience,p.from_month,p.to_month,t.last_month,COALESCE(t.reason,p.reason) AS reason
     FROM fee_plan_subjects x JOIN fee_plan_status p ON p.id=x.plan_id LEFT JOIN fee_plan_stops t ON t.id=x.id JOIN users m ON m.id=x.created_by LEFT JOIN fee_plan_decisions d ON d.subject_id=x.id LEFT JOIN users c ON c.id=d.decided_by WHERE x.school_id=?) WHERE 1=1`),
   list(`SELECT * FROM (SELECT s.id,s.month,s.status,s.created_by,s.created_at,s.reason AS answer,s.decided_by,s.decided_at,m.name AS maker,c.name AS checker,
     (SELECT json_group_array(json_object('name',l.name,'designation',l.designation,'basic',l.basic,'absent_days',l.absent_days,'deduction',l.deduction-l.advance,'advance',l.advance,'extra',l.extra,'net',l.net,'note',l.note,
       'before',(SELECT b.basic FROM salary_lines b JOIN salary_sheet_status q ON q.id=b.sheet_id AND q.status='approved' AND q.month<s.month WHERE b.school_id=l.school_id AND b.staff_id=l.staff_id ORDER BY q.month DESC LIMIT 1))) FROM (SELECT * FROM salary_lines WHERE sheet_id=s.id ORDER BY name,id) l) AS lines
     FROM salary_sheet_status s JOIN users m ON m.id=s.created_by LEFT JOIN users c ON c.id=s.decided_by WHERE s.school_id=?) WHERE 1=1`),
   db.all("SELECT s.id,s.counted_on,s.counted,s.expected,s.difference,s.note,'pending' AS status,s.counted_by AS created_by,s.counted_at AS created_at,m.name AS maker FROM finance_cash_status s JOIN users m ON m.id=s.counted_by WHERE s.school_id=? AND s.status='submitted' ORDER BY s.counted_at LIMIT 50",[school])
  ]);
  const base=(r,type,x)=>({type,id:r.id,status:r.status==='submitted'?'pending':r.status,by:r.maker,at:r.created_at,answer:r.answer||'',answered_by:r.checker||'',answered_at:r.decided_at||'',can_decide:r.status==='pending'&&money&&(alone||r.created_by!==u.id),can_withdraw:r.status==='pending'&&!alone&&r.created_by===u.id&&type!=='cash',...x});
  const controlTitle={student_concession:'Fee discount',class_fee:'Change a monthly fee',account_create:'New login',account_enable:'Switch a login on',account_disable:'Switch a login off',account_reset:'New password for a login'};
  return [
   ...finance.map(r=>base(r,'finance',describeFinance(r))),
   ...controls.map(r=>{const amount=['student_concession','class_fee'].includes(r.kind);return base(r,'control',{title:controlTitle[r.kind]||'Change',amount:amount?r.new_value:null,detail:[r.about,amount?'Every month, was '+rupees(r.old_value||0):'',r.reason].filter(Boolean).join('. ')})}),
   ...plans.map(r=>base(r,'plan',{title:r.kind==='stop'?'Stop a fee: '+r.head_name:'New fee: '+r.head_name,amount:r.amount,detail:[r.audience==='school'?'Whole school':'Chosen classes or students',r.kind==='stop'?'Last month '+simpleMonth(r.last_month):r.to_month===r.from_month?'Once, in '+simpleMonth(r.from_month):'Every month from '+simpleMonth(r.from_month),r.reason].filter(Boolean).join('. ')})),
   ...sheets.map(r=>{const lines=JSON.parse(r.lines),sum=k=>lines.reduce((n,l)=>n+l[k],0),cut=lines.filter(l=>l.deduction),back=lines.filter(l=>l.advance),extra=lines.filter(l=>l.extra),fresh=lines.filter(l=>l.before===null),changed=lines.filter(l=>l.before!==null&&l.before!==l.basic),names=x=>x.length>3?x.length+' people':x.map(l=>l.name).join(', ');
    return base(r,'salary',{title:simpleMonth(r.month)+' salaries',amount:sum('net'),lines,detail:[lines.length+(lines.length===1?' person':' people'),cut.length?rupees(sum('deduction'))+' cut from '+names(cut):'Nothing cut',back.length?rupees(sum('advance'))+' of advances returned by '+names(back):'',extra.length?rupees(sum('extra'))+' extra for '+names(extra):'',changed.length?'Salary changed for '+names(changed):'',fresh.length&&fresh.length<lines.length?'New on the list: '+names(fresh):''].filter(Boolean).join('. ')})}),
   ...cash.map(r=>base(r,'cash',{title:'Cash does not match',amount:r.difference,detail:r.counted_on+': counted '+rupees(r.counted)+', should be '+rupees(r.expected)+(r.note?'. '+r.note:'')}))
  ];
 }

 if(path==='/api/requests'&&method==='GET'){
  if(params.get('count')==='1')return ok({waiting:await waitingCount()});
  const rows=await requests();
  return ok({waiting:rows.filter(r=>r.status==='pending').sort((a,b)=>a.at<b.at?-1:1),answered:rows.filter(r=>r.status!=='pending').sort((a,b)=>a.answered_at<b.answered_at?1:-1).slice(0,12)});
 }

 async function activity(before,limit,hide=''){
  const end=before||'9999',at=(col='created_at')=>' AND '+col+'<? ORDER BY '+col+' DESC LIMIT '+limit;
  const [paid,asked,answered,controls,sheets,other]=await Promise.all([
   db.all('SELECT * FROM (SELECT p.created_at,p.amount,p.method,x.name AS who,s.name AS student,p.receipt_no FROM payments p JOIN users x ON x.id=p.collected_by JOIN challans h ON h.school_id=p.school_id AND h.id=p.challan_id JOIN students s ON s.school_id=h.school_id AND s.id=h.student_id WHERE p.school_id=?) WHERE 1=1'+at(),[school,end]),
   db.all('SELECT * FROM ('+financeRequestSql+' AND NOT EXISTS(SELECT 1 FROM salary_lines l WHERE l.id=r.id)) WHERE 1=1'+at(),[school,end]),
   db.all('SELECT * FROM ('+financeRequestSql+" AND NOT EXISTS(SELECT 1 FROM salary_lines l WHERE l.id=r.id)) WHERE decided_at IS NOT NULL AND decided_by<>created_by AND answer<>'"+PAID_WITH_LIST+"'"+at('decided_at'),[school,end]),
   db.all("SELECT * FROM (SELECT r.kind,r.old_value,r.new_value,r.status,r.created_at,r.decided_at,m.name AS maker,c.name AS checker,CASE r.kind WHEN 'student_concession' THEN (SELECT s.name FROM students s WHERE s.school_id=r.school_id AND s.id=r.target_id) WHEN 'class_fee' THEN (SELECT k.grade||' '||k.section FROM classes k WHERE k.school_id=r.school_id AND k.id=r.target_id) WHEN 'account_create' THEN json_extract(r.subject,'$.name') ELSE (SELECT t.name FROM users t WHERE t.id=r.target_id) END AS about FROM control_status r JOIN users m ON m.id=r.created_by LEFT JOIN users c ON c.id=r.decided_by WHERE r.school_id=?) WHERE 1=1"+at(),[school,end]),
   db.all('SELECT s.month,s.status,s.created_at,s.decided_at,m.name AS maker,c.name AS checker,(SELECT SUM(net) FROM salary_lines l WHERE l.sheet_id=s.id) AS net FROM salary_sheet_status s JOIN users m ON m.id=s.created_by LEFT JOIN users c ON c.id=s.decided_by WHERE s.school_id=?'+at('s.created_at'),[school,end]),
   db.all("SELECT a.event,a.created_at,x.name AS who,COALESCE((SELECT s.name FROM students s WHERE s.school_id=a.school_id AND s.id=a.entity_id),(SELECT f.name FROM staff_profiles f WHERE f.school_id=a.school_id AND f.id=a.entity_id),(SELECT t.name FROM users t WHERE t.school_id=a.school_id AND t.id=a.entity_id AND t.id<>a.actor_id),(SELECT k.grade||' '||k.section FROM classes k WHERE k.school_id=a.school_id AND k.id=a.entity_id),'') AS about FROM audit a JOIN users x ON x.id=a.actor_id WHERE a.school_id=? AND a.event NOT IN('fee.payment_recorded','finance.approval_requested','account.signed_out') AND a.event NOT LIKE 'finance.approval\\_%' ESCAPE '\\' AND a.event NOT LIKE 'control.%' AND a.event NOT LIKE 'salary.%' AND a.event<>? AND a.created_at<? ORDER BY a.created_at DESC LIMIT "+limit,[school,hide,end])
  ]);
  const what=describeFinance,lower=s=>s.charAt(0).toLowerCase()+s.slice(1),words={approved:'Approved',rejected:'Rejected',withdrawn:'Took back'};
  const names={'student.admitted':'Added student','student.profile_updated':'Changed student','student.details_updated':'Changed details of','student.photo_saved':'Saved a photo of','student.photo_removed':'Removed the photo of','student.leaving_certificate':'Made a leaving certificate for','student.character_certificate':'Made a character certificate for','student.certificate_cancelled':'Cancelled a certificate of','attendance.saved':'Saved attendance','attendance.correction_requested':'Changed old attendance','challans.generated':'Made the monthly challans','class.created':'Added class','class.settings_updated':'Changed class','staff.created':'Added staff','staff.updated':'Changed staff','staff.archived':'Removed staff','staff.reactivated':'Brought back staff','account.created':'Made a login for','account.disabled':'Switched off the login of','account.enabled':'Switched on the login of','account.password_reset':'Gave a new password to','account.signed_in':'Signed in','account.mfa_enabled':'Turned on two-step sign-in','account.mfa_recovery_replaced':'Made new recovery codes','salary.advance_asked':'Asked for an advance','account.password_changed':'Changed their own password','exam.created':'Made an exam','exam.marks_saved':'Saved marks','exam.submitted':'Sent a result','homework.created':'Posted homework','finance.cash_counted':'Counted the cash','finance.cash_confirmed':'Confirmed the cash count','finance.cash_rejected':'Rejected a cash count','teacher.class_assigned':'Gave a class to','teacher.class_unassigned':'Took a class from','hr.attendance_recorded':'Saved staff attendance','fee_plan.requested':'Asked to add a fee'};
  const plain=e=>{const t=e.replace(/[._]/g,' ').trim();return t.charAt(0).toUpperCase()+t.slice(1)};
  const control={student_concession:'fee discount',class_fee:'monthly fee',account_create:'new login',account_enable:'switch on the login',account_disable:'switch off the login',account_reset:'new password'};
  const rows=[
   ...paid.map(r=>({at:r.created_at,who:r.who,text:'Took a fee from '+r.student,amount:r.amount,money:true})),
   ...asked.map(r=>{const d=what(r),own=r.decided_by===r.created_by&&r.status==='approved',salary=r.answer===PAID_WITH_LIST;return {at:r.created_at,who:r.maker,text:salary?'Paid the salary of '+(JSON.parse(r.about||'{}').text||''):(own?d.title:'Asked: '+lower(d.title)),detail:salary?'':d.detail,amount:d.amount,money:true}}),
   ...answered.map(r=>{const d=what(r);return {at:r.decided_at,who:r.checker,text:(words[r.status]||'Answered')+': '+lower(d.title),detail:d.detail,amount:d.amount,money:true}}),
   ...controls.flatMap(r=>{const d={amount:['student_concession','class_fee'].includes(r.kind)?r.new_value:null,money:true},t=control[r.kind]+(r.about?', '+r.about:'');return [{...d,at:r.created_at,who:r.maker,text:'Asked: '+t},...(r.decided_at&&r.decided_at<end?[{...d,at:r.decided_at,who:r.checker,text:(words[r.status]||'Answered')+': '+t}]:[])]}),
   ...sheets.flatMap(r=>[{at:r.created_at,who:r.maker,text:'Sent the '+simpleMonth(r.month)+' salary list',amount:r.net,money:true},...(r.decided_at&&r.decided_at<end?[{at:r.decided_at,who:r.checker,text:(words[r.status]||'Answered')+': '+simpleMonth(r.month)+' salaries',amount:r.net,money:true}]:[])]),
   ...other.map(r=>({at:r.created_at,who:r.who,text:(names[r.event]||plain(r.event))+(r.about?' '+r.about:''),amount:null,money:false}))
  ].sort((a,b)=>a.at<b.at?1:-1);
  return {rows:rows.slice(0,limit),more:rows.length>limit};
 }
 if(path==='/api/activity'&&method==='GET'){
  if(u.role!=='admin')fail(403,'Only the director and the administrator can open the activity list.');
  const before=params.get('before')||'';if(before&&!/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(before))fail(400,'Invalid activity page.');
  return ok(await activity(before,60));
 }

 // Salaries: one list a month, one decision, then a Pay button for each person, the same way fees work.
 const salaryRows=async m=>{
  const end=new Date(Date.UTC(Number(m.slice(0,4)),Number(m.slice(5)),0)).toISOString().slice(0,10),through=m===current?today:end;
  const rows=await db.all(`SELECT f.id AS staff_id,f.staff_no,f.name,f.designation,f.joined_on,f.status AS staff_status,r.amount AS salary,c.absent_days AS set_days,c.deduction AS set_cut,c.extra AS set_extra,c.note AS set_note,c.advance AS set_advance,COALESCE(v.balance,0) AS advance_left,
    (SELECT COUNT(*) FROM hr_attendance_current h WHERE h.school_id=f.school_id AND h.staff_id=f.id AND h.status='Absent' AND h.day LIKE ?2||'-%') AS absences,
    l.id AS line_id,l.basic,l.absent_days,l.deduction,l.extra,l.advance,l.net,l.note,l.sheet_id,l.sheet_status,(SELECT MAX(p.posted_on) FROM finance_operations p WHERE p.school_id=o.school_id AND p.target_id=o.id AND p.kind='obligation_pay') AS paid_on,(SELECT COUNT(*) FROM hr_attendance_current h WHERE h.school_id=f.school_id AND h.staff_id=f.id AND h.status='Late' AND h.day LIKE ?2||'-%') AS late_days,o.id AS owed_id,o.amount AS owed_amount,o.balance,o.paid
   FROM staff_profiles f LEFT JOIN salary_rates r ON r.school_id=f.school_id AND r.staff_id=f.id LEFT JOIN salary_changes c ON c.school_id=f.school_id AND c.staff_id=f.id AND c.month=?2 LEFT JOIN staff_advance_balances v ON v.school_id=f.school_id AND v.staff_id=f.id
   LEFT JOIN (SELECT l.*,s.status AS sheet_status FROM salary_lines l JOIN salary_sheet_status s ON s.id=l.sheet_id AND s.status IN('pending','approved') AND s.month=?2 WHERE l.school_id=?1) l ON l.staff_id=f.id
   LEFT JOIN finance_obligation_balances o ON o.school_id=f.school_id AND o.kind='salary_accrue' AND o.target_id=f.id AND o.period=?2
   WHERE f.school_id=?1 AND ((f.status='active' AND f.joined_on<=?3) OR l.id IS NOT NULL OR o.id IS NOT NULL) ORDER BY f.name,f.id LIMIT 600`,[school,m,through]);
  return rows.map(r=>{
   const basic=r.basic??(r.owed_id?r.owed_amount:r.salary),days=r.line_id?r.absent_days:r.owed_id?0:r.set_days??r.absences,cut=r.line_id?r.deduction-r.advance:r.owed_id?0:r.set_cut??(basic?Math.min(basic,Math.round(basic/30*days)):0),extra=r.line_id?r.extra:r.owed_id?0:r.set_extra??0,before=basic?basic-cut+extra:0;
   // An advance comes back out of the salary, normally not more than half of it in one month.
   const advance=r.line_id?r.advance:r.owed_id?0:Math.min(r.advance_left,r.set_advance??Math.floor(before/2)),net=r.line_id?r.net:before-advance;
   return {staff_id:r.staff_id,staff_no:r.staff_no,name:r.name,designation:r.designation,salary:basic??null,absent_days:days,deduction:cut,extra,advance,advance_left:r.advance_left,late_days:r.late_days,paid_on:r.paid_on||null,net,note:(r.line_id?r.note:r.set_note)||'',line_id:r.line_id||null,owed_id:r.owed_id||null,paid:r.paid||0,balance:r.owed_id?r.balance:net,
    status:r.owed_id?(r.balance<=0?'paid':'approved'):r.line_id?'waiting':!r.salary?'unset':net>0?'ready':'nothing'};
  });
 };
 if(path==='/api/home'&&method==='GET'){
  const m=month(params.get('month')||current),[fees,cash,counted,spent,att,classes,waiting,log,pay,pupils,unbilled]=await Promise.all([
   db.one(`WITH i AS MATERIALIZED(SELECT id,student_id,net_total AS total FROM finance_invoice_totals WHERE school_id=?1 AND month=?2),p AS MATERIALIZED(SELECT challan_id,SUM(amount) AS paid FROM finance_invoice_payment_events WHERE school_id=?1 AND challan_id IN(SELECT id FROM i) GROUP BY challan_id),b AS MATERIALIZED(SELECT i.student_id,i.total,COALESCE(p.paid,0) AS paid FROM i LEFT JOIN p ON p.challan_id=i.id)
    SELECT COUNT(*) AS challans,COALESCE(SUM(total),0) AS billed,COALESCE(SUM(paid),0) AS received,COALESCE(SUM(total-paid),0) AS owed,COUNT(DISTINCT CASE WHEN total>paid THEN student_id END) AS owing FROM b`,[school,m]),
   db.one('SELECT COALESCE(SUM(amount),0) AS n FROM finance_cash_book WHERE school_id=? AND posted_on<=?',[school,today]),
   db.one("SELECT counted_on,difference,status FROM finance_cash_status WHERE school_id=? AND status<>'rejected' ORDER BY counted_on DESC LIMIT 1",[school]),
   db.one("SELECT (SELECT COALESCE(SUM(amount),0) FROM finance_vouchers v WHERE v.school_id=?1 AND v.posted_on LIKE ?2||'-%' AND v.credit_account IN('cash','bank') AND v.debit_account IN('rent','utilities','supplies','maintenance','other-expense','equipment','other-assets','salary') AND NOT EXISTS(SELECT 1 FROM finance_voucher_reversals r WHERE r.school_id=v.school_id AND r.voucher_id=v.id)) AS expenses,(SELECT COALESCE(SUM(amount),0) FROM finance_operations o WHERE o.school_id=?1 AND o.posted_on LIKE ?2||'-%' AND o.kind='obligation_pay') AS paid",[school,m]),
   db.one("SELECT COUNT(*) AS marked,COALESCE(SUM(a.status IN('Present','Late')),0) AS came FROM attendance a JOIN students s ON s.school_id=a.school_id AND s.id=a.student_id AND s.status='active' WHERE a.school_id=? AND a.day=?",[school,today]),
   db.one("SELECT COUNT(*) AS classes,COALESCE(SUM(NOT EXISTS(SELECT 1 FROM attendance a WHERE a.school_id=s.school_id AND a.day=? AND a.student_id IN(SELECT id FROM students z WHERE z.school_id=s.school_id AND z.class_id=s.class_id))),0) AS unmarked,COALESCE(SUM(n),0) AS students FROM (SELECT school_id,class_id,COUNT(*) AS n FROM students WHERE school_id=? AND status='active' GROUP BY school_id,class_id) s",[today,school]),
   waitingCount(),u.role==='admin'?activity('',8,'account.signed_in'):{rows:[]},salaryRows(current),db.one("SELECT COUNT(*) AS n FROM students WHERE school_id=? AND status='active'",[school]),
   db.one("SELECT COUNT(*) AS n FROM students s WHERE s.school_id=? AND s.status='active' AND NOT EXISTS(SELECT 1 FROM challans c WHERE c.school_id=s.school_id AND c.student_id=s.id AND c.month=?)",[school,current])]);
  const people=s=>pay.filter(r=>r.status===s).length;
  return ok({month:m,today,fees,cash:cash.n,counted,spent:spent.expenses+spent.paid,attendance:{...att,...classes},waiting,students:pupils.n,unbilled:unbilled.n,salaries:{people:pay.length,unset:people('unset'),ready:people('ready'),waiting:people('waiting'),due:people('approved'),paid:people('paid')},activity:log.rows});
 }

 if(path==='/api/expenses'&&method==='GET'){
  const m=month(params.get('month')||current),spend=Object.keys(simpleAccounts).filter(k=>k!=='salary'),inList=JSON.stringify(spend);
  const [done,asked]=await Promise.all([
   db.all("SELECT v.id,v.posted_on,v.description,v.debit_account AS account,v.credit_account AS paid_from,v.amount,x.name AS who,EXISTS(SELECT 1 FROM finance_voucher_reversals r WHERE r.school_id=v.school_id AND r.voucher_id=v.id) AS cancelled,EXISTS(SELECT 1 FROM finance_approval_requests q WHERE q.school_id=v.school_id AND q.kind='voucher_reverse' AND json_extract(q.payload,'$.target_id')=v.id AND NOT EXISTS(SELECT 1 FROM finance_approval_decisions d WHERE d.school_id=q.school_id AND d.request_id=q.id)) AS cancelling FROM finance_vouchers v JOIN users x ON x.id=v.created_by WHERE v.school_id=? AND v.posted_on LIKE ?||'-%' AND v.credit_account IN('cash','bank') AND v.debit_account IN(SELECT value FROM json_each(?)) ORDER BY v.posted_on DESC,v.created_at DESC LIMIT 300",[school,m,inList]),
   db.all("SELECT r.id,json_extract(r.payload,'$.posted_on') AS posted_on,json_extract(r.payload,'$.description') AS description,json_extract(r.payload,'$.debit_account') AS account,json_extract(r.payload,'$.credit_account') AS paid_from,json_extract(r.payload,'$.amount') AS amount,x.name AS who,COALESCE(d.decision,'pending') AS status,d.reason AS answer FROM finance_approval_requests r JOIN users x ON x.id=r.created_by LEFT JOIN finance_approval_decisions d ON d.school_id=r.school_id AND d.request_id=r.id WHERE r.school_id=? AND r.kind='voucher' AND COALESCE(d.decision,'pending')<>'approved' AND json_extract(r.payload,'$.posted_on') LIKE ?||'-%' AND json_extract(r.payload,'$.credit_account') IN('cash','bank') AND json_extract(r.payload,'$.debit_account') IN(SELECT value FROM json_each(?)) ORDER BY r.created_at DESC LIMIT 100",[school,m,inList])]);
  return ok({month:m,total:done.reduce((n,r)=>n+(r.cancelled?0:r.amount),0),rows:[...asked,...done.map(r=>({...r,status:r.cancelled?'cancelled':r.cancelling?'cancelling':'approved'}))].map(r=>({...r,account_name:simpleAccounts[r.account]}))});
 }

 if(path==='/api/salaries'&&method==='GET'){
  const m=month(params.get('month')||current),[staff,sheets]=await Promise.all([salaryRows(m),db.all('SELECT s.id,s.status,s.reason,s.created_by,s.created_at,c.name AS answered_by FROM salary_sheet_status s LEFT JOIN users c ON c.id=s.decided_by WHERE s.school_id=? AND s.month=? ORDER BY s.created_at DESC LIMIT 20',[school,m])]);
  const waiting=sheets.find(s=>s.status==='pending')||null;
  return ok({month:m,today,staff,waiting:waiting&&{id:waiting.id,can_withdraw:waiting.created_by===u.id,can_decide:money&&(alone||waiting.created_by!==u.id)},rejected:sheets[0]?.status==='rejected'?{reason:sheets[0].reason,by:sheets[0].answered_by}:null,can_approve:alone});
 }
 if(path==='/api/salaries/person'&&method==='POST'){
  const b=await readBody(),m=month(b.month),person=(await salaryRows(m)).find(r=>r.staff_id===b.staff_id);if(!person)fail(404,'Staff member not found for this month.');
  if(person.line_id||person.owed_id)fail(409,'This salary is already on a list. It cannot be changed now.');
  const salary=whole(b.salary,'Monthly salary'),days=whole(b.absent_days,'Absent days',31),cut=whole(b.deduction,'Amount cut'),extra=whole(b.extra,'Extra amount'),note=typeof b.note==='string'?b.note.trim():'',advance=b.advance===undefined?null:whole(b.advance,'Advance returned');
  if(advance&&advance>person.advance_left)fail(400,'Only '+rupees(person.advance_left)+' of the advance is left.');if(!salary)fail(400,'Enter the monthly salary.');if(cut+(advance||0)>salary+extra)fail(400,'The cut is more than the salary.');if(note.length>200)fail(400,'The note can hold up to 200 characters.');
  await db.batch([op('INSERT INTO salary_rates VALUES(?,?,?,?,?) ON CONFLICT(school_id,staff_id) DO UPDATE SET amount=excluded.amount,updated_by=excluded.updated_by,updated_at=excluded.updated_at',school,person.staff_id,salary,u.id,now()),
   op('INSERT INTO salary_changes VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(school_id,staff_id,month) DO UPDATE SET absent_days=excluded.absent_days,deduction=excluded.deduction,extra=excluded.extra,note=excluded.note,advance=excluded.advance,updated_by=excluded.updated_by,updated_at=excluded.updated_at',school,person.staff_id,m,days,cut,extra,note,u.id,now(),advance),audit('salary.details_saved',person.staff_id)]);
  return ok({ok:true});
 }
 const approve=(sheet,reason)=>{
  // The list is posted as ordinary salary records, one for each person, dated inside its month.
  const end=new Date(Date.UTC(Number(sheet.month.slice(0,4)),Number(sheet.month.slice(5)),0)).toISOString().slice(0,10),on=sheet.month===current?today:end,at=now();
  return [op('INSERT INTO salary_decisions VALUES(?,?,?,?,?,?)',sheet.id,school,'approved',reason,u.id,at),
   op("INSERT INTO finance_approval_requests SELECT l.id,l.school_id,l.id,'voucher',json_object('workflow','salary_accrue','target_id',l.staff_id,'related_id','','period',s.month,'posted_on',?,'amount',l.net,'account','salary','reference','','reason','Salary for '||s.month),s.created_by,? FROM salary_lines l JOIN salary_sheets s ON s.id=l.sheet_id WHERE l.school_id=? AND l.sheet_id=?",on,at,school,sheet.id),
   op("INSERT INTO finance_approval_decisions SELECT l.school_id,l.id,'approved','Approved with the salary list',?,? FROM salary_lines l WHERE l.school_id=? AND l.sheet_id=?",u.id,at,school,sheet.id),audit('salary.list_approved',sheet.id)];
 };
 if(path==='/api/salaries/send'&&method==='POST'){
  const b=await readBody(),m=month(b.month),id=key(b.request_id),old=await db.one('SELECT s.*,(SELECT SUM(net) FROM salary_lines l WHERE l.sheet_id=s.id) AS net FROM salary_sheet_status s WHERE s.id=?',[id]);
  if(old){if(old.school_id===school&&old.created_by===u.id&&old.month===m)return ok({id,status:old.status,replayed:true});fail(409,'Request identifier was used for different details.')}
  const lines=(await salaryRows(m)).filter(r=>r.status==='ready'),total=lines.reduce((n,l)=>n+l.net,0);
  if(!lines.length)fail(409,'There is nobody to put on the list. Enter a salary first.');
  if(b.total!==total)fail(409,'A salary changed while this page was open. Check the list and send it again.');
  await db.batch([op('INSERT INTO salary_sheets VALUES(?,?,?,?,?)',id,school,m,u.id,now()),
   op("INSERT INTO salary_lines SELECT json_extract(value,'$.id'),?,?,json_extract(value,'$.staff_id'),json_extract(value,'$.name'),json_extract(value,'$.designation'),json_extract(value,'$.salary'),json_extract(value,'$.absent_days'),json_extract(value,'$.cut'),json_extract(value,'$.extra'),json_extract(value,'$.net'),json_extract(value,'$.note'),json_extract(value,'$.advance') FROM json_each(?)",school,id,JSON.stringify(lines.map(l=>({...l,cut:l.deduction+l.advance,id:uuid()})))),audit('salary.list_sent',id),
   ...(alone?approve({id,month:m},'Entered and approved'):[])]);
  return ok({id,status:alone?'approved':'pending',people:lines.length,total},201);
 }
 if(path==='/api/salaries/advance'&&method==='POST'){
  const b=await readBody(),request=key(b.request_id),amount=whole(b.amount,'Amount'),from=b.account;if(!amount)fail(400,'Enter the amount.');if(!['cash','bank'].includes(from))fail(400,'Choose cash or bank.');
  const f=await db.one("SELECT id,name FROM staff_profiles WHERE school_id=? AND id=? AND status='active'",[school,typeof b.staff_id==='string'?b.staff_id:'']);if(!f)fail(404,'Staff member not found.');
  const old=await db.one('SELECT r.id,r.created_by,a.staff_id,a.amount FROM finance_approval_requests r LEFT JOIN staff_advances a ON a.request_id=r.id WHERE r.school_id=? AND r.request_key=?',[school,request]);
  if(old){if(old.created_by===u.id&&old.staff_id===f.id&&old.amount===amount)return ok({id:old.id,replayed:true});fail(409,'Request identifier was used for different details.')}
  const id=uuid(),at=now(),payload=JSON.stringify({posted_on:today,debit_account:'salary',credit_account:from,amount,description:'Salary advance for '+f.name,reference:''});
  await db.batch([op('INSERT INTO finance_approval_requests VALUES(?,?,?,?,?,?,?)',id,school,request,'voucher',payload,u.id,at),op('INSERT INTO staff_advances VALUES(?,?,?,?,?,?)',id,school,f.id,amount,u.id,at),...(alone?[op('INSERT INTO finance_approval_decisions VALUES(?,?,?,?,?,?)',school,id,'approved','Entered and approved',u.id,at)]:[]),audit('salary.advance_asked',f.id)]);
  return ok({id,status:alone?'approved':'pending'},201);
 }
 const decide=path.match(/^\/api\/salaries\/([^/]+)\/decision$/);
 if(decide&&method==='POST'){
  const b=await readBody(),reason=typeof b.reason==='string'?b.reason.trim():'',sheet=await db.one('SELECT * FROM salary_sheet_status WHERE school_id=? AND id=?',[school,decide[1]]);
  if(!sheet)fail(404,'Salary list not found.');if(!['approved','rejected','withdrawn'].includes(b.decision))fail(400,'Approve, reject or take back the list.');if(reason.length<3||reason.length>300)fail(400,'Write a short reason.');
  if(sheet.status!=='pending'){if(sheet.status===b.decision&&sheet.decided_by===u.id)return ok({id:sheet.id,status:sheet.status,replayed:true});fail(409,'This list was already answered.')}
  if(b.decision==='withdrawn'?sheet.created_by!==u.id:!money||sheet.created_by===u.id&&!soleAdmin(u))fail(403,b.decision==='withdrawn'?'Only the person who sent the list can take it back.':'Only the director can answer this.');
  if(b.decision==='approved'){const twice=await db.one("SELECT l.name FROM salary_lines l JOIN finance_operations o ON o.school_id=l.school_id AND o.kind='salary_accrue' AND o.target_id=l.staff_id AND o.period=? WHERE l.sheet_id=? LIMIT 1",[sheet.month,sheet.id]);if(twice)fail(409,twice.name+' already has a salary for this month. Reject this list, so the office can send it again without that person.')}
  await db.batch(b.decision==='approved'?approve(sheet,reason):[op('INSERT INTO salary_decisions VALUES(?,?,?,?,?,?)',sheet.id,school,b.decision,reason,u.id,now()),audit('salary.list_'+b.decision,sheet.id)]);
  return ok({id:sheet.id,status:b.decision},201);
 }
 if(path==='/api/salaries/pay'&&method==='POST'){
  const b=await readBody(),request=key(b.request_id),from=b.account;if(!['cash','bank'].includes(from))fail(400,'Choose cash or bank.');
  const owed=await db.one("SELECT o.*,d.decided_by AS approver,x.active AS approver_active,x.role AS approver_role,(SELECT user_id FROM school_director s WHERE s.school_id=o.school_id) AS director FROM finance_obligation_balances o JOIN finance_approval_decisions d ON d.school_id=o.school_id AND d.request_id=o.id JOIN users x ON x.id=d.decided_by WHERE o.school_id=? AND o.id=? AND o.kind='salary_accrue'",[school,typeof b.owed_id==='string'?b.owed_id:'']);
  if(!owed)fail(404,'Salary not found.');
  const old=await db.one('SELECT r.*,d.decision FROM finance_approval_requests r LEFT JOIN finance_approval_decisions d ON d.school_id=r.school_id AND d.request_id=r.id WHERE r.school_id=? AND r.request_key=?',[school,request]);
  if(old){const p=JSON.parse(old.payload);if(old.created_by===u.id&&p.target_id===owed.id&&p.account===from)return ok({id:old.id,status:old.decision||'pending',replayed:true});fail(409,'Request identifier was used for different details.')}
  if(owed.balance<=0)fail(409,'This salary is already paid.');
  if(await db.one("SELECT 1 FROM finance_approval_requests r WHERE r.school_id=? AND json_extract(r.payload,'$.workflow')='obligation_pay' AND json_extract(r.payload,'$.target_id')=? AND NOT EXISTS(SELECT 1 FROM finance_approval_decisions d WHERE d.school_id=r.school_id AND d.request_id=r.id)",[school,owed.id]))fail(409,'This payment is already waiting for the director.');
  // Approving the salary covers paying it in full. An older salary that the director never saw still goes to the director.
  const covered=!!owed.approver_active&&owed.approver_role==='admin'&&(!owed.director||owed.approver===owed.director)&&(owed.approver!==u.id||soleAdmin(u)),decider=covered?owed.approver:money?u.id:null,id=uuid(),at=now();
  const payload=JSON.stringify({workflow:'obligation_pay',target_id:owed.id,related_id:'',period:'',posted_on:today,amount:owed.balance,account:from,reference:'',reason:'Salary for '+owed.period});
  await db.batch([op('INSERT INTO finance_approval_requests VALUES(?,?,?,?,?,?,?)',id,school,request,'voucher',payload,u.id,at),...(decider?[op('INSERT INTO finance_approval_decisions VALUES(?,?,?,?,?,?)',school,id,'approved',PAID_WITH_LIST,decider,at)]:[]),audit(decider?'salary.paid':'salary.payment_requested',owed.target_id)]);
  return ok({id,status:decider?'approved':'pending',amount:owed.balance},201);
 }
 fail(405,'Unsupported method.');
}
