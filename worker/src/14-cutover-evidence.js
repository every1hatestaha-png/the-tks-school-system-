// Current target evidence, computed in one SQL statement. No importer or source-data upload exposed to the Worker.
const cutoverAccountCodes=['cash','bank','clearing','receivable','other-assets','equipment','payables','trade-payable','salary-payable','advances','equity','fee-income','concessions','other-income','salary','rent','utilities','supplies','maintenance','other-expense'];
export async function cutoverEvidence(db,s,day=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Karachi'})){
 const r=await db.one(`WITH scope AS (SELECT ? sid,? cutoff),
 school AS (SELECT demo FROM schools WHERE id=(SELECT sid FROM scope)),
 j AS MATERIALIZED (SELECT event_id,posted_on,amount,debit_account,credit_account FROM finance_journal WHERE school_id=(SELECT sid FROM scope) AND posted_on<=(SELECT cutoff FROM scope)),
 src AS MATERIALIZED (SELECT event_id,posted_on,amount,fee_billed,fee_settled FROM finance_source_manifest WHERE school_id=(SELECT sid FROM scope) AND posted_on<=(SELECT cutoff FROM scope)),
 legs AS (SELECT debit_account account,amount delta FROM j UNION ALL SELECT credit_account account,-amount delta FROM j),
 grouped AS (SELECT account,SUM(delta) net FROM legs WHERE account IS NOT NULL GROUP BY account),
 obligations AS (SELECT COALESCE(SUM(CASE WHEN kind='supplier_bill' THEN balance ELSE 0 END),0) suppliers,COALESCE(SUM(CASE WHEN kind='salary_accrue' THEN balance ELSE 0 END),0) salaries,COALESCE(SUM(CASE WHEN balance<0 THEN 1 ELSE 0 END),0) negative FROM finance_obligation_balances WHERE school_id=(SELECT sid FROM scope)),
 advance AS (SELECT COALESCE(SUM(balance),0) total,COALESCE(SUM(CASE WHEN balance<0 THEN 1 ELSE 0 END),0) negative FROM finance_advance_balances WHERE school_id=(SELECT sid FROM scope))
 SELECT school.demo,
 (SELECT COUNT(*) FROM classes WHERE school_id=(SELECT sid FROM scope)) classes,
 (SELECT COUNT(*) FROM students WHERE school_id=(SELECT sid FROM scope) AND status='active') active_students,
 (SELECT COUNT(*) FROM students WHERE school_id=(SELECT sid FROM scope) AND status='inactive') inactive_students,
 (SELECT COUNT(*) FROM staff_profiles WHERE school_id=(SELECT sid FROM scope)) staff,
 (SELECT COUNT(*) FROM challans WHERE school_id=(SELECT sid FROM scope)) invoices,
 (SELECT COUNT(*) FROM payments WHERE school_id=(SELECT sid FROM scope)) receipts,
 (SELECT COUNT(*) FROM inv_asset_state WHERE school_id=(SELECT sid FROM scope)) assets,
 (SELECT COUNT(*) FROM inv_stock_state WHERE school_id=(SELECT sid FROM scope)) stock_items,
 (SELECT COUNT(*) FROM attendance WHERE school_id=(SELECT sid FROM scope)) attendance,
 (SELECT COUNT(*) FROM exams WHERE school_id=(SELECT sid FROM scope)) exams,
 (SELECT COUNT(*) FROM exam_subjects WHERE school_id=(SELECT sid FROM scope)) subjects,
 (SELECT COUNT(*) FROM marks WHERE school_id=(SELECT sid FROM scope)) marks,
 (SELECT COUNT(*) FROM finance_vouchers WHERE school_id=(SELECT sid FROM scope)) vouchers,
 (SELECT COUNT(*) FROM finance_payment_reversals WHERE school_id=(SELECT sid FROM scope)) receipt_reversals,
 (SELECT COUNT(*) FROM finance_operations WHERE school_id=(SELECT sid FROM scope)) finance_operations,
 (SELECT COUNT(*) FROM inv_approved WHERE school_id=(SELECT sid FROM scope)) inventory_events,
 (SELECT COUNT(*) FROM j) journal_events,(SELECT COUNT(*) FROM src) source_events,
 (SELECT COALESCE(SUM(amount),0) FROM j) journal_volume,(SELECT COALESCE(SUM(amount),0) FROM src) source_volume,
 (SELECT COUNT(*)-COUNT(DISTINCT event_id) FROM j)+(SELECT COUNT(*)-COUNT(DISTINCT event_id) FROM src) duplicate_events,
 (SELECT COUNT(*) FROM j WHERE amount<=0 OR debit_account IS NULL OR credit_account IS NULL OR debit_account=credit_account OR posted_on IS NULL OR date(posted_on,'+0 days') IS NULL OR date(posted_on,'+0 days')<>posted_on) invalid_postings,
 -- Challans issued early are planned postings; anything else in the future is an error.
 (SELECT COUNT(*) FROM finance_journal WHERE school_id=(SELECT sid FROM scope) AND posted_on>(SELECT cutoff FROM scope) AND kind NOT IN('Fee bill','Concession','Early payment applied')) future_entries,
 (SELECT COUNT(*) FROM challans c WHERE c.school_id=(SELECT sid FROM scope) AND EXISTS(SELECT 1 FROM challan_lines l WHERE l.school_id=c.school_id AND l.challan_id=c.id) AND (c.gross<>(SELECT SUM(amount) FROM challan_lines l WHERE l.school_id=c.school_id AND l.challan_id=c.id) OR c.concession<>(SELECT SUM(concession) FROM challan_lines l WHERE l.school_id=c.school_id AND l.challan_id=c.id))) line_mismatches,
 (SELECT COUNT(*) FROM src x WHERE NOT EXISTS(SELECT 1 FROM j y WHERE y.event_id=x.event_id AND y.posted_on=x.posted_on AND y.amount=x.amount)) missing_postings,
 (SELECT COUNT(*) FROM j y WHERE NOT EXISTS(SELECT 1 FROM src x WHERE x.event_id=y.event_id AND x.posted_on=y.posted_on AND x.amount=y.amount)) extra_postings,
 (SELECT COUNT(*) FROM finance_receipt_balance_violations WHERE school_id=(SELECT sid FROM scope)) invoice_violations,
 (SELECT COALESCE(SUM(fee_billed-fee_settled),0) FROM src) expected_receivable,
 obligations.suppliers expected_supplier,obligations.salaries expected_salary,advance.total+COALESCE((SELECT SUM(CASE WHEN p.paid_on<=z.cutoff THEN p.amount ELSE 0 END-CASE WHEN p.applies=1 AND p.applied_on<=z.cutoff THEN p.amount ELSE 0 END-CASE WHEN p.applies=0 AND p.reversed_on<=z.cutoff THEN p.amount ELSE 0 END) FROM finance_prepaid_receipts p CROSS JOIN scope z WHERE p.school_id=z.sid),0) expected_advance,
 obligations.negative+advance.negative negative_liabilities,
 (SELECT json_group_object(account,CAST(net AS TEXT)) FROM grouped) account_balances,
 (SELECT json_object('closed_through',p.closed_through,'accounts',p.accounts,'events',p.events,'volume',p.volume) FROM finance_period_snapshots p WHERE p.school_id=(SELECT sid FROM scope) ORDER BY p.closed_through DESC LIMIT 1) stored
 FROM school CROSS JOIN obligations CROSS JOIN advance`,[s,day]);
 if(!r)throw Error('Current school not found');
 const issues=[],countKeys=['classes','active_students','inactive_students','staff','invoices','receipts','assets','stock_items'],
 recordKeys=['attendance','exams','subjects','marks','vouchers','receipt_reversals','finance_operations','inventory_events'],
 metricKeys=['journal_events','source_events','journal_volume','source_volume','duplicate_events','invalid_postings','future_entries','missing_postings','extra_postings','invoice_violations','negative_liabilities','line_mismatches'];
 const safeInt=n=>Number.isSafeInteger(n)&&n>=0;
 const counts=Object.fromEntries(countKeys.map(k=>[k,r[k]])),record_counts=Object.fromEntries(recordKeys.map(k=>[k,r[k]])),checks=Object.fromEntries(metricKeys.map(k=>[k,r[k]]));
 if([...Object.values(counts),...Object.values(record_counts),...Object.values(checks)].some(n=>!safeInt(n)))issues.push('Counts or journal volumes exceed supported integer precision.');
 const raw=JSON.parse(r.account_balances||'{}');
 if(Object.keys(raw).some(k=>!cutoverAccountCodes.includes(k)))issues.push('Unmapped ledger account present.');
 const signed=Object.fromEntries(cutoverAccountCodes.map(k=>[k,Number(raw[k]??0)]));
 if(Object.values(signed).some(n=>!Number.isSafeInteger(n)))issues.push('Account balance exceeds supported whole-PKR precision.');
 const trial_balance=Object.fromEntries(cutoverAccountCodes.map(k=>[k,{debit:Math.max(0,signed[k]),credit:Math.max(0,-signed[k])}]));
 if(Object.values(signed).every(Number.isSafeInteger)){
  const debit=Object.values(trial_balance).reduce((n,v)=>n+BigInt(v.debit),0n),credit=Object.values(trial_balance).reduce((n,v)=>n+BigInt(v.credit),0n);
  if(debit!==credit||debit>BigInt(Number.MAX_SAFE_INTEGER)||credit>BigInt(Number.MAX_SAFE_INTEGER))issues.push('Trial balance is unequal or exceeds supported precision.');
 }
 const controls={cash:signed.cash,bank:signed.bank,receivable:r.expected_receivable,'trade-payable':r.expected_supplier,'salary-payable':r.expected_salary,advances:r.expected_advance};
 if(Object.values(controls).some(n=>!safeInt(n)))issues.push('Negative or unsupported control balance; accountant mapping required.');
 if(controls.receivable!==signed.receivable||controls['trade-payable']!==-signed['trade-payable']||controls['salary-payable']!==-signed['salary-payable']||controls.advances!==-signed.advances)issues.push('Independent target subledgers disagree with the journal.');
 if(checks.journal_events!==checks.source_events||checks.journal_volume!==checks.source_volume||checks.duplicate_events||checks.invalid_postings||checks.missing_postings||checks.extra_postings)issues.push('Journal source-event integrity mismatch.');
 if(checks.future_entries)issues.push('Future-dated entries exist; current-cutoff snapshot cannot be compared.');
 if(checks.invoice_violations||checks.negative_liabilities||checks.line_mismatches)issues.push('Historical invoice or liability integrity exception.');
 if(r.stored){const p=JSON.parse(r.stored),want=typeof p.accounts==='string'?JSON.parse(p.accounts):p.accounts,end=p.closed_through+'-31',got=await db.all('SELECT account,SUM(n) net,COUNT(*) legs,SUM(ABS(n)) moved FROM (SELECT debit_account account,amount n FROM finance_journal WHERE school_id=? AND posted_on<=? UNION ALL SELECT credit_account,-amount FROM finance_journal WHERE school_id=? AND posted_on<=?) GROUP BY account',[s,end,s,end]);
  if(got.length!==Object.keys(want).length||got.some(x=>want[x.account]!==x.net)||got.reduce((n,x)=>n+x.legs,0)!==2*p.events||got.reduce((n,x)=>n+x.moved,0)!==2*p.volume)issues.push('Stored closing balances disagree with the journal.');}
 if(!checks.source_events)issues.push('No financial history exercised; obtain separate accounting acceptance.');
 if(r.demo!==1)issues.push('This environment is not authorized for migration rehearsal.');
 return {evidence_version:1,environment:r.demo===1?'synthetic staging':'not authorized',generated_at:new Date().toISOString(),comparison_ready:issues.length===0,launch_authorized:false,
  control_basis:{cash:'target journal; independent source cash count required',bank:'target journal; independent bank reconciliation required',receivable:'independent target source manifest','trade-payable':'independent target obligation register','salary-payable':'independent target obligation register',advances:'independent target advance register'},
  snapshot:{schema_version:1,as_of:day,currency:'PKR',counts,trial_balance,controls},record_counts,checks,issues};
}

