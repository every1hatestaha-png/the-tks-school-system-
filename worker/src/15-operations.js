// Operational monitoring covers only the schools that match this deployment. It does not write financial or school records.
const operationsRelease='0.46.0',operationsHealthCron='*/15 * * * *',operationsFinanceCron='30 21 * * *',operationsManualWindow=15*60*1000,operationsRetention=30*86400000;
const operationsSchemaNames=['approval_policy','school_director','school_director_finance','salary_sheets','salary_lines','salary_decisions','salary_decision_guard','staff_advances','student_photos','student_certificates','student_certificates_left','student_certificates_cancel_only','staff_advance_balances','salary_line_advance','finance_period_closures','auth_rate_limits','finance_journal','attendance_revisions','finance_receipt_historical_cap','exam_publication_complete','finance_approval_requests','finance_bank_status','finance_fee_adjustments','finance_operations','finance_bank_deferred','finance_invoice_payment_events','hr_employment_history','hr_leave_status','hr_attendance_current','hr_departments','comm_message_status','comm_inbox_scope','comm_dispatch_seals','comm_case_access','inv_asset_state','inv_stock_state','inv_bill_capacity','inv_decision_guard','institution_config_versions','institution_config_decisions','institution_config_status','institution_version_guard','institution_decision_guard','auth_write_checks','auth_write_check_session','auth_write_check_discard','finance_source_manifest','finance_close_source_integrity','sessions_user_expiry','finance_operations_posting_date','session_activity','session_activity_last_seen','session_activity_on_insert','session_idle_checks','session_idle_check_expiry','session_idle_check_discard','operations_monitor_runs','operations_monitor_retention','access_control_policy','control_requests','control_decisions','control_apply','control_decision_guard','control_gate_guard','control_student_concession','control_class_fee','control_user_insert','control_user_access','account_activations','mfa_factors','mfa_recovery_codes','audit_changes','audit_link_changes','student_profiles','guardians','student_guardians','user_students','family_user_created','guardian_primary_insert','guardian_renamed','fee_heads','fee_plans','fee_plan_targets','fee_plan_stops','fee_plan_decisions','fee_plan_status','fee_plan_decision_guard','challan_lines','billing_runs','billing_run_guard','finance_prepaid_receipts','academic_requests','academic_attendance_items','academic_decisions','academic_request_status','marks_current','academic_decision_guard','academic_decision_apply','exam_publication_reviewed','attendance_locked_insert','attendance_locked_update','admin_batch_seals','admin_batch_seal_guard','finance_period_snapshots','deployment_mode','deployment_mode_guard','school_mode_insert','finance_bank_match_sets','finance_bank_match_open_guard','finance_bank_match_set_apply','finance_period_snapshot_take','challan_bill_day','finance_cash_book','finance_cash_counts','finance_cash_count_day','finance_cash_decisions','finance_cash_status','finance_cash_count_guard','finance_cash_counts_no_update','finance_cash_counts_no_delete','finance_cash_decision_guard','finance_cash_decisions_no_update','finance_cash_decisions_no_delete'];
const operationsIssueLabels={
 schema_missing:'Required database schema objects missing',
 secret_missing:'Required authentication configuration unavailable',
 unsupported_environment:'Environment not authorized',
 database_read_failed:'Database or query unavailable',
 financial_history_empty:'No financial history exercised',
 financial_source_mismatch:'Independent source and journal postings differ',
 subledger_mismatch:'Target financial control accounts disagree',
 invoice_or_liability_exception:'Historical invoice or liability exception',
 future_postings:'Future-dated postings require review',
 mapping_or_precision:'Account mapping or precision requires review',
 financial_review:'Financial evidence requires review'
};
const operationsKinds={service:{label:'Service / schema',cadence_minutes:15,stale_after_minutes:45},finance:{label:'Financial integrity',cadence_minutes:1440,stale_after_minutes:2160}};
export async function operationsSchemaCheck(db){
 const row=await db.one('SELECT COUNT(*) n FROM sqlite_master WHERE name IN(SELECT value FROM json_each(?))',[JSON.stringify(operationsSchemaNames)]);
 return row?.n===operationsSchemaNames.length;
}
/** The last argument passes on checks the caller has already done.
 * @param {any} db @param {any} school @param {any} kind @param {{schemaOK?:boolean,secretOK?:boolean}} [known] */
async function operationsAssessment(db,school,kind,{schemaOK,secretOK=true}={}){
 const started=Date.now();let status='pass',issues=[];
 try{
  const sc=await db.one('SELECT demo FROM schools WHERE id=?',[school]);
  if(sc?.demo!==demoFlag()){status='failed';issues=['unsupported_environment']}
  else if(!(schemaOK??await operationsSchemaCheck(db))){status='failed';issues=['schema_missing']}
  else if(!secretOK){status='failed';issues=['secret_missing']}
  else if(kind==='finance'){
   const evidence=await cutoverEvidence(db,school),c=evidence.checks;
   if(!evidence.comparison_ready){
    status='attention';
    if(!c.source_events)issues.push('financial_history_empty');
    if(c.source_events!==c.journal_events||c.source_volume!==c.journal_volume||c.duplicate_events||c.invalid_postings||c.missing_postings||c.extra_postings)issues.push('financial_source_mismatch');
    if(c.invoice_violations||c.negative_liabilities||c.line_mismatches)issues.push('invoice_or_liability_exception');
    if(c.future_entries)issues.push('future_postings');
    if(evidence.issues.some(x=>/subledgers disagree|closing balances disagree/.test(x)))issues.push('subledger_mismatch');
    if(evidence.issues.some(x=>/precision|mapping|Unmapped|Trial balance/.test(x)))issues.push('mapping_or_precision');
    if(!issues.length)issues.push('financial_review');
   }
  }
 }catch{status='failed';issues=['database_read_failed']}
 return {status,issues,checked_at:Date.now(),duration_ms:Math.min(600000,Math.max(0,Date.now()-started))};
}
const operationsInsert=(school,kind,source,slot,result)=>({sql:'INSERT INTO operations_monitor_runs VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(school_id,kind,source,slot_at) DO NOTHING',args:[school,kind,source,slot,result.checked_at,result.status,JSON.stringify(result.issues),result.duration_ms,operationsRelease]});
const operationsSafeEvent=(event,fields={},level='log')=>console[level](JSON.stringify({event,release:operationsRelease,...fields}));
export async function operationsSweep(db,{cron,scheduledTime,secretOK=true,log=operationsSafeEvent}){
 if(![operationsHealthCron,operationsFinanceCron].includes(cron)||!Number.isSafeInteger(scheduledTime)||scheduledTime<0)throw Error('Unknown monitor schedule.');
 const kind=cron===operationsHealthCron?'service':'finance',slot=kind==='service'?Math.floor(scheduledTime/operationsManualWindow)*operationsManualWindow:scheduledTime;
 // Do not silently omit tenants if the staging environment exceeds the accepted scope.
 const schools=await db.all('SELECT id FROM schools WHERE demo=? ORDER BY id LIMIT 51',[demoFlag()]);
 if(productionMode&&!schools.length)return {kind,schools:0,pass:0,attention:0,failed:0};
 if(schools.length>50||!schools.length)throw Error('Synthetic monitoring scope unavailable.');
 let schemaOK=false;try{schemaOK=await operationsSchemaCheck(db)}catch{}
 let pass=0,attention=0,failed=0;
 for(const school of schools){
  const assessment=await operationsAssessment(db,school.id,kind,{schemaOK,secretOK});
  await db.batch([operationsInsert(school.id,kind,'scheduled',slot,assessment)]);
  if(assessment.status==='pass')pass++;else if(assessment.status==='attention')attention++;else failed++;
 }
 // Deterministic retention for expired/revoked staging sessions and obsolete
 // throttling buckets. Only schools that match this deployment are touched.
 if(kind==='service'&&schemaOK&&secretOK){
  const t=Date.now();
  await db.batch([
   {sql:`DELETE FROM sessions WHERE user_id IN(SELECT u.id FROM users u JOIN schools s ON s.id=u.school_id WHERE s.demo=?)
    AND (expires_at<=? OR NOT EXISTS(SELECT 1 FROM session_activity a WHERE a.token_hash=sessions.token_hash AND a.last_seen_at>?) OR EXISTS(SELECT 1 FROM users u WHERE u.id=sessions.user_id AND u.active=0))`,args:[demoFlag(),t,t-1800000]},
   {sql:'DELETE FROM auth_rate_limits WHERE window_start<? AND NOT EXISTS(SELECT 1 FROM schools WHERE demo<>?)',args:[t-86400000,demoFlag()]}
  ]);
 }
 // Bounded telemetry retention, never delete financial records or access audits.
 if(kind==='finance')await db.batch([{sql:'DELETE FROM operations_monitor_runs WHERE slot_at<?',args:[Date.now()-operationsRetention]}]);
 log('operations_sweep',{kind,schools:schools.length,pass,attention,failed},failed?'error':attention?'warn':'log');
 return {kind,schools:schools.length,pass,attention,failed};
}
async function operationsStatus(db,s,at=Date.now()){
 const selectRows=await db.all(`WITH ranked AS (
 SELECT kind,source,slot_at,checked_at,status,issue_codes,duration_ms,release,ROW_NUMBER() OVER(PARTITION BY kind,source ORDER BY slot_at DESC) rank
 FROM operations_monitor_runs WHERE school_id=?
 ) SELECT kind,source,slot_at,checked_at,status,issue_codes,duration_ms,release FROM ranked WHERE rank=1`,[s]);
 const history=await db.all('SELECT kind,source,slot_at,checked_at,status,issue_codes,duration_ms,release FROM operations_monitor_runs WHERE school_id=? ORDER BY checked_at DESC,kind LIMIT 20',[s]);
 const read=r=>r?{kind:r.kind,source:r.source,slot_at:new Date(r.slot_at).toISOString(),checked_at:new Date(r.checked_at).toISOString(),status:r.status,issues:JSON.parse(r.issue_codes).map(k=>operationsIssueLabels[k]||'Operational review required'),duration_ms:r.duration_ms,release:r.release}:null;
 const checks=Object.entries(operationsKinds).map(([kind,config])=>{
  const automatic=selectRows.find(x=>x.kind===kind&&x.source==='scheduled'),manual=selectRows.find(x=>x.kind===kind&&x.source==='manual');
  // Evaluate the scheduled slot's age, not merely a delayed invocation's completion time.
  const state=!automatic?'not_observed':at-automatic.slot_at>config.stale_after_minutes*60000?'stale':automatic.status;
  return {kind,...config,automatic_state:state,automatic:read(automatic),manual:read(manual)};
 });
 const slot=Math.floor(at/operationsManualWindow)*operationsManualWindow;
 return {release:operationsRelease,as_of:new Date(at).toISOString(),checks,history:history.map(read),manual_available:!selectRows.some(x=>x.source==='manual'&&x.slot_at===slot),retention_days:30,external_alert_delivery:'not_configured',launch_authorized:false};
}
async function operationsManual(db,s,at=Date.now()){
 const slot=Math.floor(at/operationsManualWindow)*operationsManualWindow;
 const sc=await db.one('SELECT demo FROM schools WHERE id=?',[s]);if(sc?.demo!==demoFlag())return null;
 const existing=await db.one("SELECT COUNT(*) n FROM operations_monitor_runs WHERE school_id=? AND source='manual' AND slot_at=?",[s,slot]);
 if(existing.n)return {replayed:true,...await operationsStatus(db,s)};
 const service=await operationsAssessment(db,s,'service'),finance=await operationsAssessment(db,s,'finance',{schemaOK:service.status==='pass'});
 await db.batch([operationsInsert(s,'service','manual',slot,service),operationsInsert(s,'finance','manual',slot,finance)]);
 return {replayed:false,...await operationsStatus(db,s)};
}

