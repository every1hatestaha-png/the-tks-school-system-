// Shared accounting service for credentialed Node and private D1 staging.
const ledgerAccounts=[
 ['1000','cash','Cash on hand','Asset'],['1010','bank','Bank','Asset'],['1020','clearing','Receipts clearing','Asset'],
 ['1100','receivable','Fee receivables','Asset'],['1200','other-assets','Other assets','Asset'],['1300','equipment','Equipment','Asset'],
 ['2000','payables','Legacy / other payables','Liability'],['2010','trade-payable','Supplier payables','Liability'],['2020','salary-payable','Salary payables','Liability'],['2030','advances','Student advance liabilities','Liability'],['3000','equity','Opening balances / equity','Equity'],
 ['4000','fee-income','Fee income','Income'],['4010','concessions','Fee concessions (contra-income)','Income'],['4100','other-income','Other income','Income'],
 ['5000','salary','Staff salaries','Expense'],['5100','rent','Rent','Expense'],['5200','utilities','Utilities','Expense'],
 ['5300','supplies','School supplies','Expense'],['5400','maintenance','Maintenance','Expense'],['5900','other-expense','Other expenses','Expense']
].map(([code,key,name,type])=>({code,key,name,type,protected:['receivable','fee-income','concessions','trade-payable','salary-payable','advances'].includes(key)}));
// Invoices settled above their value on any day, among those with activity after the last closed month. Same rule as the
// finance_receipt_balance_violations view, but it reads only the touched invoices. Parameters: school, after, to.
export const overpaidSql=`touched AS MATERIALIZED (SELECT DISTINCT challan_id FROM finance_invoice_payment_events WHERE school_id=?1 AND paid_on>?2 AND paid_on<=?3),
   settled AS (SELECT p.challan_id,p.paid_on AS day,p.amount FROM touched t JOIN payments p ON p.school_id=?1 AND p.challan_id=t.challan_id
    UNION ALL SELECT p.challan_id,r.reversed_on,-p.amount FROM touched t JOIN payments p ON p.school_id=?1 AND p.challan_id=t.challan_id JOIN finance_payment_reversals r ON r.school_id=?1 AND r.payment_id=p.id
    UNION ALL SELECT p.challan_id,o.posted_on,-o.amount FROM finance_operations o JOIN payments p ON p.school_id=?1 AND p.id=o.target_id JOIN touched t ON t.challan_id=p.challan_id WHERE o.school_id=?1 AND o.kind='fee_refund'
    UNION ALL SELECT o.related_id,o.posted_on,o.amount FROM finance_operations o JOIN touched t ON t.challan_id=o.related_id WHERE o.school_id=?1 AND o.kind='advance_apply'
    UNION ALL SELECT a.challan_id,a.posted_on,a.amount FROM touched t JOIN finance_fee_adjustments a ON a.school_id=?1 AND a.challan_id=t.challan_id),
   running AS (SELECT challan_id,day,SUM(SUM(amount)) OVER(PARTITION BY challan_id ORDER BY day ROWS UNBOUNDED PRECEDING) AS net FROM settled GROUP BY challan_id,day),
   overpaid AS (SELECT COUNT(DISTINCT r.challan_id) AS n FROM running r JOIN challans c ON c.school_id=?1 AND c.id=r.challan_id WHERE r.day<=?3 AND r.net>c.gross-c.concession)`;
// Stored balances of the latest closed month before the given one, or zero when nothing is closed yet.
export async function financeBase(db,school,month){
 const r=await db.one('SELECT * FROM finance_period_snapshots WHERE school_id=? AND closed_through<? ORDER BY closed_through DESC LIMIT 1',[school,month]);
 return r?{...r,accounts:JSON.parse(r.accounts),after:r.closed_through+'-31'}:{accounts:{},events:0,volume:0,fee_billed:0,fee_settled:0,after:''};
}
export async function financeApi({db,u,path,method,params,readBody,fail,uuid,now}){
 if(!path.startsWith('/api/finance/'))return null;
 if(!['admin','accountant'].includes(u.role))fail(403,'Finance access is not available for your role.');
 const school=u.school_id,schoolDay=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Karachi'}),ok=(data,status=200)=>({status,data});
 const date=(v,label)=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||Number.isNaN(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)fail(400,label+' must be a valid date.');return v};
 const str=(v,label,min=1,max=300)=>{if(typeof v!=='string'||v.trim().length<min||v.length>max)fail(400,label+' must be '+min+'–'+max+' characters.');return v.trim()};
 const audit=(event,id)=>({sql:'INSERT INTO audit SELECT ?,?,?,?,?,? WHERE changes()>0',args:[uuid(),school,u.id,event,id,now()]});
 if(path==='/api/finance/report'&&method==='GET'){
  const m=params.get('month');if(typeof m!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(m))fail(400,'Select a valid reporting month.');
  const from=m+'-01',to=m+'-31',journalMode=params.get('include_journal')??'1';if(!['0','1'].includes(journalMode))fail(400,'Invalid journal mode.');const includeJournal=journalMode==='1';
  const offsetRaw=params.get('offset')||'0',offset=Number(offsetRaw);if(!/^\d+$/.test(offsetRaw)||!Number.isSafeInteger(offset)||offset>10000000)fail(400,'Invalid journal page.');
  // A closed month cannot change, so its stored balances are the starting point and only later postings are read.
  const base=await financeBase(db,school,m),after=base.after;
  // All other report metrics and the journal page are read from one statement/snapshot.
  const overpaid=db.one('WITH '+overpaidSql+' SELECT n FROM overpaid',[school,after,to]);
  const result=await db.all(`WITH journal AS MATERIALIZED (SELECT * FROM finance_journal WHERE school_id=? AND posted_on>? AND posted_on<=?), legs AS (
    SELECT debit_account AS account,posted_on,amount AS debit,0 AS credit FROM journal UNION ALL
    SELECT credit_account,posted_on,0,amount FROM journal
   ), totals AS (SELECT account, SUM(CASE WHEN posted_on<? THEN debit-credit ELSE 0 END) AS opening,
    SUM(CASE WHEN posted_on>=? THEN debit ELSE 0 END) AS debit,
    SUM(CASE WHEN posted_on>=? THEN credit ELSE 0 END) AS credit,SUM(debit-credit) AS closing FROM legs GROUP BY account),
   source_entries AS MATERIALIZED (SELECT event_id,posted_on,amount,fee_billed,fee_settled FROM finance_source_manifest WHERE school_id=? AND posted_on>? AND posted_on<=?),
   source AS (SELECT COUNT(*) AS n,COALESCE(SUM(amount),0) AS volume,COALESCE(SUM(fee_billed),0) AS billed,COALESCE(SUM(fee_settled),0) AS received,
    COALESCE(SUM(CASE WHEN posted_on>=? THEN fee_billed ELSE 0 END),0) AS month_billed,
    COALESCE(SUM(CASE WHEN posted_on>=? THEN fee_settled ELSE 0 END),0) AS month_received
    FROM source_entries),
   journal_check AS (SELECT COUNT(*) AS n,COALESCE(SUM(amount),0) AS volume,COUNT(DISTINCT event_id) AS distinct_n,
    COALESCE(SUM(CASE WHEN amount<=0 OR debit_account IS NULL OR credit_account IS NULL OR debit_account=credit_account THEN 1 ELSE 0 END),0) AS invalid FROM journal),
   source_difference AS (SELECT COUNT(*) n FROM source_entries s WHERE NOT EXISTS(SELECT 1 FROM journal j WHERE j.event_id=s.event_id AND j.posted_on=s.posted_on AND j.amount=s.amount)),
   fee AS (SELECT source.*,
    COALESCE((SELECT SUM(CASE WHEN o.kind='supplier_bill' THEN o.amount WHEN o.kind='obligation_debit' THEN o.amount ELSE -o.amount END) FROM finance_operations o LEFT JOIN finance_operations root ON root.school_id=o.school_id AND root.id=o.target_id WHERE o.school_id=? AND o.posted_on<=? AND (o.kind='supplier_bill' OR (o.kind IN('obligation_debit','obligation_pay','obligation_credit') AND root.kind='supplier_bill'))),0) AS supplier_expected,
    COALESCE((SELECT SUM(CASE WHEN o.kind='salary_accrue' THEN o.amount WHEN o.kind='obligation_debit' THEN o.amount ELSE -o.amount END) FROM finance_operations o LEFT JOIN finance_operations root ON root.school_id=o.school_id AND root.id=o.target_id WHERE o.school_id=? AND o.posted_on<=? AND (o.kind='salary_accrue' OR (o.kind IN('obligation_debit','obligation_pay','obligation_credit') AND root.kind='salary_accrue'))),0) AS salary_expected,
    COALESCE((SELECT SUM(CASE WHEN kind='advance_receive' THEN amount ELSE -amount END) FROM finance_operations WHERE school_id=? AND posted_on<=? AND kind IN('advance_receive','advance_apply','advance_refund')),0)
    +COALESCE((SELECT SUM(CASE WHEN p.paid_on<=z.d THEN p.amount ELSE 0 END-CASE WHEN p.applies=1 AND p.applied_on<=z.d THEN p.amount ELSE 0 END-CASE WHEN p.applies=0 AND p.reversed_on<=z.d THEN p.amount ELSE 0 END) FROM finance_prepaid_receipts p CROSS JOIN (SELECT ? AS d) z WHERE p.school_id=? AND p.applied_on>?),0) AS advance_expected FROM source),
   period AS (SELECT * FROM journal WHERE posted_on>=?), page AS (SELECT * FROM period ORDER BY posted_on DESC,event_id LIMIT ? OFFSET ?)
   SELECT 'account' AS kind,json_object('account',account,'opening',opening,'debit',debit,'credit',credit,'closing',closing) AS payload FROM totals
   UNION ALL SELECT 'meta',json_object(
    'fee',json_object('billed',fee.billed,'received',fee.received,'month_billed',fee.month_billed,'month_received',fee.month_received,'supplier_expected',fee.supplier_expected,'salary_expected',fee.salary_expected,'advance_expected',fee.advance_expected),
    'source',json_object('n',source.n,'volume',source.volume),
    'journal_check',json_object('n',jc.n,'volume',jc.volume,'distinct_n',jc.distinct_n,'invalid',jc.invalid),
    'difference',source_difference.n,'count',(SELECT COUNT(*) FROM period),
    'closure',(SELECT json_object('closed_through',closed_through,'reason',reason,'created_at',created_at) FROM finance_period_closures WHERE school_id=? ORDER BY closed_through DESC LIMIT 1)
   ) FROM fee CROSS JOIN source CROSS JOIN journal_check jc CROSS JOIN source_difference
   UNION ALL SELECT 'journal',json_object('event_id',event_id,'posted_on',posted_on,'kind',kind,'document_no',document_no,'description',description,'debit_account',debit_account,'credit_account',credit_account,'amount',amount,'source_id',source_id,'reversal_no',reversal_no,'reference',external_reference,'actor_id',actor_id,'created_at',created_at,'original_document',original_document) FROM page`,[school,after,to,from,from,from,school,after,to,from,from,school,to,school,to,school,to,to,school,after,from,includeJournal?100:0,offset,school]);
  const unpack=kind=>result.filter(x=>x.kind===kind).map(x=>JSON.parse(x.payload));
  const by=new Map(unpack('account').map(x=>[x.account,x]));
  for(const [account,net] of Object.entries(base.accounts)){const x=by.get(account)||{account,opening:0,debit:0,credit:0,closing:0};by.set(account,{...x,opening:x.opening+net,closing:x.closing+net})}
  const accounts=ledgerAccounts.map(a=>({...a,opening:0,debit:0,credit:0,closing:0,...by.get(a.key)}));
  const sum=(rows,k)=>rows.reduce((n,x)=>n+Number(x[k]||0),0),period=(type)=>accounts.filter(a=>a.type===type),balance=key=>accounts.find(a=>a.key===key).closing;
  const debit=sum(accounts,'debit'),credit=sum(accounts,'credit'),closingDebit=sum(accounts.filter(a=>a.closing>0),'closing'),closingCredit=-sum(accounts.filter(a=>a.closing<0),'closing');
  const income=sum(period('Income'),'credit')-sum(period('Income'),'debit'),expense=sum(period('Expense'),'debit')-sum(period('Expense'),'credit');
  const moneyAccounts=accounts.filter(a=>['cash','bank'].includes(a.key)),cashIn=sum(moneyAccounts,'debit'),cashOut=sum(moneyAccounts,'credit');
  const meta=unpack('meta')[0],fee=meta.fee,bad=await overpaid,total={n:meta.count},journal=unpack('journal');
  fee.billed+=base.fee_billed;fee.received+=base.fee_settled;for(const x of [meta.source,meta.journal_check]){x.n+=base.events;x.volume+=base.volume}meta.journal_check.distinct_n+=base.events;
  const ar=fee.billed-fee.received;
  const source=meta.source,check=meta.journal_check,difference=meta.difference,closure=typeof meta.closure==='string'?JSON.parse(meta.closure):meta.closure||null,unknown=[...by.keys()].filter(k=>!ledgerAccounts.some(a=>a.key===k)).length;
  const sourceReconciled=source.n===check.n&&source.volume===check.volume&&difference===0&&check.n===check.distinct_n&&check.invalid===0&&unknown===0&&ar===balance('receivable');
  return ok({month:m,closure:closure||null,closed:!!closure&&m<=closure.closed_through,accounts,journal,journal_included:includeJournal,offset,total:total.n,page_size:100,summary:{debit,credit,closing_debit:closingDebit,closing_credit:closingCredit,income,expense,surplus:income-expense,cash_in:cashIn,cash_out:cashOut,cash_balance:balance('cash'),bank_balance:balance('bank'),clearing_balance:balance('clearing'),supplier_payable:-balance('trade-payable'),salary_payable:-balance('salary-payable'),advance_liability:-balance('advances'),supplier_expected:fee.supplier_expected,salary_expected:fee.salary_expected,advance_expected:fee.advance_expected,fee_receivable:balance('receivable'),fee_expected:ar,fee_billed:fee.month_billed,fee_received:fee.month_received,overpaid:bad.n,source_events:source.n,journal_events:check.n,source_volume:source.volume,journal_volume:check.volume,invalid_postings:check.invalid,duplicate_events:check.n-check.distinct_n,source_event_mismatches:difference,unmapped_accounts:unknown,source_reconciled:sourceReconciled,reconciled:sourceReconciled&&debit===credit&&closingDebit===closingCredit&&fee.supplier_expected===-balance('trade-payable')&&fee.salary_expected===-balance('salary-payable')&&fee.advance_expected===-balance('advances')&&bad.n===0}});
 }
 if(path==='/api/finance/close-period'&&method==='POST'){
  if(u.role!=='admin')fail(403,'Only administration can close accounting periods.');
  const b=await readBody(),m=b.month,reason=str(b.reason,'Closure reason',3);
  if(typeof m!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)||m>=schoolDay().slice(0,7))fail(400,'Choose a completed month before the current month.');
  if(b.confirm!==true)fail(400,'Explicit confirmation is required.');
  const id=uuid(),created=now();
  const rs=await db.batch([{sql:"INSERT INTO finance_period_closures SELECT ?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM finance_period_closures WHERE school_id=? AND closed_through>=?) AND NOT EXISTS(SELECT 1 FROM finance_receipt_balance_violations WHERE school_id=?)",args:[id,school,m,reason,u.id,created,school,m,school]},audit('finance.period_closed',id)]);
  if(!rs[0].changes)fail(409,'Period is already closed or an overpayment needs review.');
  return ok({id,closed_through:m},201);
 }
 if(path==='/api/finance/vouchers'&&method==='POST'){
  const b=await readBody(),postedOn=date(b.posted_on,'Posting date'),description=str(b.description,'Description',3),reference=b.reference?str(b.reference,'Reference',1,120):'';
  if(postedOn>schoolDay())fail(400,'Posting date cannot be in the future.');
  if(typeof b.request_id!=='string'||! /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(b.request_id))fail(400,'A valid unique request ID is required.');
  if(!Number.isInteger(b.amount)||b.amount<1||b.amount>100000000)fail(400,'Amount must be a positive whole PKR value up to 100,000,000.');
  const debit=ledgerAccounts.find(a=>a.key===b.debit_account&&!a.protected),credit=ledgerAccounts.find(a=>a.key===b.credit_account&&!a.protected);
  if(!debit||!credit||debit.key===credit.key)fail(400,'Select two distinct, non-protected accounts.');
  if(u.role!=='admin'&&[debit.key,credit.key].includes('equity'))fail(403,'Only an administrator may post to equity.');
  const id=uuid(),number='JV-'+uuid().replaceAll('-','').slice(0,16).toUpperCase();
  const rs=await db.batch([{sql:'INSERT INTO finance_vouchers VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(school_id,request_id) DO NOTHING',args:[id,school,b.request_id.toLowerCase(),number,postedOn,debit.key,credit.key,b.amount,description,reference,u.id,now()]},audit('finance.voucher_posted',id)]);
  if(rs[0].changes)return ok({id,number,replayed:false},201);
  const old=await db.one('SELECT * FROM finance_vouchers WHERE school_id=? AND request_id=?',[school,b.request_id.toLowerCase()]);
  if(!old||old.posted_on!==postedOn||old.debit_account!==debit.key||old.credit_account!==credit.key||old.amount!==b.amount||old.description!==description||old.reference!==reference)fail(409,'Request ID was used with different voucher details.');
  return ok({id:old.id,number:old.voucher_no,replayed:true});
 }
 const reverse=path.match(/^\/api\/finance\/(payments|vouchers)\/([^/]+)\/reverse$/);
 if(reverse&&method==='POST'){
  if(u.role!=='admin')fail(403,'Only an administrator can authorize a reversal.');
  const source=reverse[1]==='payments'?'payments':'finance_vouchers',kind=reverse[1]==='payments'?'payment':'voucher',sourceDate=kind==='payment'?'paid_on':'posted_on',target='finance_'+kind+'_reversals';
  let id;try{id=decodeURIComponent(reverse[2])}catch{fail(400,'Invalid record ID.')}const b=await readBody(),on=date(b.reversed_on,'Reversal date'),reason=str(b.reason,'Reason',3),original=await db.one('SELECT id,'+sourceDate+' AS source_date FROM '+source+' WHERE school_id=? AND id=?',[school,id]);
  if(!original)fail(404,'Original posting not found.');
  if(on<original.source_date)fail(400,'Reversal cannot precede the original posting.');
  if(on>schoolDay())fail(400,'Reversal date cannot be in the future.');
  const rid=uuid(),number='RV-'+uuid().replaceAll('-','').slice(0,16).toUpperCase();
  const rs=await db.batch([{sql:'INSERT INTO '+target+' VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(school_id,'+kind+'_id) DO NOTHING',args:[rid,school,id,number,on,reason,u.id,now()]},audit('finance.'+kind+'_reversed',id)]);
  if(rs[0].changes)return ok({id:rid,number,replayed:false},201);
  const old=await db.one('SELECT * FROM '+target+' WHERE school_id=? AND '+kind+'_id=?',[school,id]);
  if(!old||old.reversed_on!==on||old.reason!==reason)fail(409,'Posting was already reversed. Original records are retained.');
  return ok({id:old.id,number:old.reversal_no,replayed:true});
 }
 fail(404,'Finance route not found.');
}

