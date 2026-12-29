// Version-controlled school configuration. No production launch switch, credentials, biometric inputs or historical changes.
const institutionReferences=[
 ['academics','Academic calendar and grading approval'],['finance','Fee and accounting policy approval'],['hr','HR and payroll policy approval'],['identity','School-owned identity and MFA approval'],
 ['privacy','Data protection and retention review'],['hosting','School-owned hosting and domain'],['recovery','Backup and recovery acceptance'],['uat','Institutional user acceptance']
];
const institutionEmpty=()=>({term_start:null,term_end:null,working_days:[],closures:[],fee_due_day:null,grading_bands:[],references:Object.fromEntries(institutionReferences.map(([key])=>[key,'']))});
function institutionValidate(raw,submit,fail){
 const blank=institutionEmpty(),keys=Object.keys(blank);
 const obj=(x,allowed)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>allowed.includes(k));
 if(!obj(raw,keys))fail(400,'Select valid configuration fields only.');
 const validDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v&&v>='2000-01-01'&&v<='2099-12-31';
 const optionalDate=(v,l)=>{if(v==null||v==='')return null;if(!validDate(v))fail(400,l+' must be a valid calendar date.');return v};
 const term_start=optionalDate(raw.term_start,'Calendar start'),term_end=optionalDate(raw.term_end,'Calendar end');
 if(term_start&&term_end&&(term_end<term_start||Date.parse(term_end)-Date.parse(term_start)>550*86400000))fail(400,'Calendar end must follow start within 550 days.');
 const working=raw.working_days??[];if(!Array.isArray(working)||working.length>7||working.some(n=>!Number.isInteger(n)||n<1||n>7)||new Set(working).size!==working.length)fail(400,'Choose unique working weekdays.');
 const closures=raw.closures??[];if(!Array.isArray(closures)||closures.length>120||closures.some(d=>!validDate(d)||!term_start||!term_end||d<term_start||d>term_end)||new Set(closures).size!==closures.length)fail(400,'Closure dates must be unique, valid and within the calendar (maximum 120).');
 const due=raw.fee_due_day??null;if(due!==null&&(!Number.isInteger(due)||due<1||due>28))fail(400,'Fee due-day default must be a whole number from 1 to 28.');
 const bands=raw.grading_bands??[];if(!Array.isArray(bands)||bands.length>12)fail(400,'Provide up to 12 grading bands.');
 const grading_bands=bands.map(b=>{if(!obj(b,['label','min_percent'])||typeof b.label!=='string'||!b.label.trim()||b.label.trim().length>20||/[\x00-\x1f\x7f]/.test(b.label)||!Number.isInteger(b.min_percent)||b.min_percent<0||b.min_percent>100)fail(400,'Each band needs a short label and a whole percentage from 0 to 100.');return {label:b.label.trim(),min_percent:b.min_percent}}).sort((a,b)=>b.min_percent-a.min_percent);
 if(grading_bands.length&&(new Set(grading_bands.map(b=>b.label.toLowerCase())).size!==grading_bands.length||new Set(grading_bands.map(b=>b.min_percent)).size!==grading_bands.length||grading_bands.at(-1).min_percent!==0))fail(400,'Grading bands need unique labels and thresholds, including a zero-percent floor.');
 const references=raw.references??{};if(!obj(references,institutionReferences.map(([k])=>k)))fail(400,'Select known launch evidence categories.');
 const normalizedRefs={};for(const [key,label] of institutionReferences){const value=references[key]??'';if(typeof value!=='string'||value.length>120||/[\x00-\x1f\x7f]/.test(value))fail(400,label+' reference must be plain text of at most 120 characters.');normalizedRefs[key]=value.trim()}
 if(submit&&(!term_start||!term_end||working.length===0||due===null))fail(400,'Configure the academic calendar, working weekdays and fee due-day before submitting.');
 return {term_start,term_end,working_days:[...working].sort((a,b)=>a-b),closures:[...closures].sort(),fee_due_day:due,grading_bands,references:normalizedRefs};
}
// One database statement gives a consistent, tenant-scoped read-only readiness snapshot.
// It deliberately returns aggregates and reference-presence flags, not records or evidence text.
async function institutionReadiness(db,s){
 const r=await db.one(`WITH
 scope AS (SELECT ? AS sid),
 sc AS (SELECT session,demo FROM schools WHERE id=(SELECT sid FROM scope)),
 config AS (SELECT revision,payload FROM institution_config_status WHERE school_id=(SELECT sid FROM scope) AND school_session=(SELECT session FROM sc) AND status='approved' ORDER BY revision DESC LIMIT 1),
 src AS MATERIALIZED (SELECT event_id,posted_on,amount,fee_billed,fee_settled FROM finance_source_manifest WHERE school_id=(SELECT sid FROM scope)),
 jrn AS MATERIALIZED (SELECT event_id,posted_on,amount,debit_account,credit_account FROM finance_journal WHERE school_id=(SELECT sid FROM scope)),
 source AS (SELECT COUNT(*) n,COUNT(DISTINCT event_id) unique_n,COALESCE(SUM(amount),0) volume,COALESCE(SUM(fee_billed-fee_settled),0) receivable FROM src),
 ledger AS (SELECT COUNT(*) n,COUNT(DISTINCT event_id) unique_n,COALESCE(SUM(amount),0) volume,
 COALESCE(SUM(CASE WHEN debit_account='receivable' THEN amount WHEN credit_account='receivable' THEN -amount ELSE 0 END),0) receivable,
 COALESCE(SUM(CASE WHEN credit_account='trade-payable' THEN amount WHEN debit_account='trade-payable' THEN -amount ELSE 0 END),0) supplier,
 COALESCE(SUM(CASE WHEN credit_account='salary-payable' THEN amount WHEN debit_account='salary-payable' THEN -amount ELSE 0 END),0) salary,
 COALESCE(SUM(CASE WHEN credit_account='advances' THEN amount WHEN debit_account='advances' THEN -amount ELSE 0 END),0) advances,
 COALESCE(SUM(CASE WHEN amount<=0 OR debit_account IS NULL OR credit_account IS NULL OR debit_account=credit_account
 OR debit_account NOT IN('cash','bank','clearing','receivable','other-assets','equipment','payables','trade-payable','salary-payable','advances','equity','fee-income','concessions','other-income','salary','rent','utilities','supplies','maintenance','other-expense')
 OR credit_account NOT IN('cash','bank','clearing','receivable','other-assets','equipment','payables','trade-payable','salary-payable','advances','equity','fee-income','concessions','other-income','salary','rent','utilities','supplies','maintenance','other-expense') THEN 1 ELSE 0 END),0) invalid FROM jrn),
 obligations AS (SELECT COALESCE(SUM(CASE WHEN kind='supplier_bill' THEN balance ELSE 0 END),0) supplier,
 COALESCE(SUM(CASE WHEN kind='salary_accrue' THEN balance ELSE 0 END),0) salary,
 COALESCE(SUM(CASE WHEN balance<0 THEN 1 ELSE 0 END),0) negative FROM finance_obligation_balances WHERE school_id=(SELECT sid FROM scope)),
 deposits AS (SELECT COALESCE(SUM(balance),0) advances,COALESCE(SUM(CASE WHEN balance<0 THEN 1 ELSE 0 END),0) negative FROM finance_advance_balances WHERE school_id=(SELECT sid FROM scope))
 SELECT sc.session,sc.demo,(SELECT revision FROM config) revision,(SELECT payload FROM config) policy,
 (SELECT COUNT(*) FROM classes WHERE school_id=(SELECT sid FROM scope)) classes,
 (SELECT COUNT(*) FROM students WHERE school_id=(SELECT sid FROM scope) AND status='active') students,
 (SELECT COUNT(*) FROM staff_profiles WHERE school_id=(SELECT sid FROM scope) AND status='active') staff,
 (SELECT COUNT(*) FROM users u LEFT JOIN account_onboarding o ON o.school_id=u.school_id AND o.user_id=u.id WHERE u.school_id=(SELECT sid FROM scope) AND u.active=1 AND u.role='admin' AND COALESCE(o.requires_change,0)=0) admins,
 (SELECT COUNT(*) FROM users u JOIN account_onboarding o ON o.school_id=u.school_id AND o.user_id=u.id WHERE u.school_id=(SELECT sid FROM scope) AND u.active=1 AND o.requires_change=1) onboarding,
 (SELECT COUNT(*) FROM finance_control_policy WHERE school_id=(SELECT sid FROM scope)) finance_control,
 (SELECT COUNT(*) FROM classes c WHERE c.school_id=(SELECT sid FROM scope) AND c.capacity<(SELECT COUNT(*) FROM students st WHERE st.school_id=c.school_id AND st.class_id=c.id AND st.status='active')) over_capacity,
 (SELECT COUNT(*) FROM challans WHERE school_id=(SELECT sid FROM scope)) invoices,
 (SELECT COUNT(*) FROM finance_operations WHERE school_id=(SELECT sid FROM scope) AND kind='salary_accrue') payroll_records,
 (SELECT COUNT(*) FROM finance_operations WHERE school_id=(SELECT sid FROM scope) AND kind='supplier_bill') supplier_records,
 (SELECT COUNT(*) FROM finance_operations WHERE school_id=(SELECT sid FROM scope) AND kind='advance_receive') advance_records,
 (SELECT COUNT(*) FROM inv_stock_state WHERE school_id=(SELECT sid FROM scope)) stock_records,
 (SELECT COUNT(*) FROM inv_bill_capacity WHERE school_id=(SELECT sid FROM scope)) allocation_records,
 (SELECT COUNT(*) FROM finance_receipt_balance_violations WHERE school_id=(SELECT sid FROM scope)) invoice_violations,
 (SELECT COUNT(*) FROM inv_stock_state WHERE school_id=(SELECT sid FROM scope) AND on_hand<0) negative_stock,
 (SELECT COUNT(*) FROM inv_bill_capacity WHERE school_id=(SELECT sid FROM scope) AND allocated>net_amount) purchase_exceptions,
 (SELECT COUNT(*) FROM finance_approval_requests a WHERE a.school_id=(SELECT sid FROM scope) AND NOT EXISTS(SELECT 1 FROM finance_approval_decisions d WHERE d.school_id=a.school_id AND d.request_id=a.id)) finance_pending,
 (SELECT COUNT(*) FROM finance_bank_status WHERE school_id=(SELECT sid FROM scope) AND status='draft') bank_pending,
 (SELECT COUNT(*) FROM inv_request_status WHERE school_id=(SELECT sid FROM scope) AND status='pending') inventory_pending,
 (SELECT COUNT(*) FROM institution_config_status WHERE school_id=(SELECT sid FROM scope) AND status='pending') config_pending,
 source.n source_count,ledger.n journal_count,source.volume source_volume,ledger.volume journal_volume,
 source.n-source.unique_n source_duplicates,ledger.n-ledger.unique_n journal_duplicates,ledger.invalid invalid_legs,
 (SELECT COUNT(*) FROM src s WHERE NOT EXISTS(SELECT 1 FROM jrn j WHERE j.event_id=s.event_id AND j.posted_on=s.posted_on AND j.amount=s.amount)) missing_postings,
 (SELECT COUNT(*) FROM jrn j WHERE NOT EXISTS(SELECT 1 FROM src s WHERE s.event_id=j.event_id AND s.posted_on=j.posted_on AND s.amount=j.amount)) extra_postings,
 source.receivable expected_receivable,ledger.receivable actual_receivable,
 obligations.salary expected_salary,ledger.salary actual_salary,obligations.supplier expected_supplier,ledger.supplier actual_supplier,
 deposits.advances expected_advances,ledger.advances actual_advances,obligations.negative+deposits.negative negative_liabilities
 FROM sc CROSS JOIN source CROSS JOIN ledger CROSS JOIN obligations CROSS JOIN deposits`,[s]);
 const p=r.policy?JSON.parse(r.policy):institutionEmpty();
 const check=(key,label,pass,detail,workspace,empty=false)=>({key,label,status:empty?'not_exercised':pass?'pass':'attention',detail,workspace});
 const ledgerOK=r.source_count===r.journal_count&&r.source_volume===r.journal_volume&&r.source_duplicates===0&&r.journal_duplicates===0&&r.invalid_legs===0&&r.missing_postings===0&&r.extra_postings===0;
 const balanceOK=r.expected_receivable===r.actual_receivable&&r.expected_salary===r.actual_salary&&r.expected_supplier===r.actual_supplier&&r.expected_advances===r.actual_advances&&r.negative_liabilities===0;
 const checks=[
 check('independent_finance','Independent financial posting integrity',ledgerOK,r.source_count+' source / '+r.journal_count+' journal events; missing or mismatched: '+r.missing_postings+'; unexpected: '+r.extra_postings+'; duplicate IDs: '+(r.source_duplicates+r.journal_duplicates)+'; invalid legs: '+r.invalid_legs,'Finance',ledgerOK&&r.source_count===0),
 check('subledgers','Receivables, payroll, suppliers and advances',balanceOK,'Expected versus ledger balances are shown below. Negative obligations: '+r.negative_liabilities,'Finance',balanceOK&&r.source_count===0),
 check('invoice_history','Historical fee balance integrity',r.invoice_violations===0,r.invoice_violations+' recorded balance violations','Fees',r.invoice_violations===0&&r.invoices===0),
 check('finance_controls','Independent finance approval policy',r.finance_control===1,r.finance_control===1?'Enabled for this tenant':'Not enabled','Finance'),
 check('capacity','Class roster capacity',r.over_capacity===0,r.over_capacity+' classes over capacity','Classes',r.classes===0),
 check('inventory','Inventory and supplier allocation integrity',r.negative_stock===0&&r.purchase_exceptions===0,r.negative_stock+' negative stock balances; '+r.purchase_exceptions+' purchase allocation exceptions','Inventory',r.negative_stock===0&&r.purchase_exceptions===0&&r.stock_records===0&&r.allocation_records===0),
 check('admin_separation','Administrator separation of duties',r.admins>=2,r.admins+' active administrators not awaiting password setup; identity/MFA still unverified','Accounts'),
 check('onboarding','Outstanding account onboarding',r.onboarding===0,r.onboarding+' active accounts awaiting required password change','Accounts'),
 check('configuration','Approved current-session policy',!!r.revision,r.revision?'Approved revision '+r.revision:'No approved policy for this session','Institution'),
 check('finance_queue','Undecided finance approvals',r.finance_pending===0,r.finance_pending+' pending','Finance'),
 check('bank_queue','Unfinalized bank statements',r.bank_pending===0,r.bank_pending+' draft statements','Finance'),
 check('inventory_queue','Pending inventory decisions',r.inventory_pending===0,r.inventory_pending+' pending','Inventory'),
 check('config_queue','Pending configuration decisions',r.config_pending===0,r.config_pending+' pending','Institution')
 ];
 const external=[...institutionReferences.map(([key,label])=>({key,label,reference_recorded:!!p.references?.[key]})),
 ...[['opening','Approved opening trial balance and independent subledgers'],['migration','Authorized migration and source-to-target reconciliation'],['security','Independent privacy and security assessment'],['capacity','School-approved capacity and peak-load acceptance'],['cutover','Written production cutover authorization']].map(([key,label])=>({key,label,reference_recorded:false}))].map(g=>({...g,verified:false,status:'external_review_required'}));
 return {as_of:new Date().toISOString(),academic_session:r.session,environment:r.demo?'synthetic staging':'not authorized',launch_authorized:false,checks,external,
 counts:{classes:r.classes,students:r.students,staff:r.staff,source_events:r.source_count,journal_events:r.journal_count,source_volume:r.source_volume,journal_volume:r.journal_volume},
 balances:[['Fee receivables',r.expected_receivable,r.actual_receivable,r.invoices],['Salary payable',r.expected_salary,r.actual_salary,r.payroll_records],['Supplier payable',r.expected_supplier,r.actual_supplier,r.supplier_records],['Student advances',r.expected_advances,r.actual_advances,r.advance_records]]};
}

