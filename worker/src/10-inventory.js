// Phase 13: immutable inventory approvals and purchase-linked allocation; never posts finance journal entries.
export async function inventoryApi({db,u,path,method,params,readBody,fail,uuid,now}){
 if(path!=='/api/inventory'&&!path.startsWith('/api/inventory/'))return null;
 const school=u.school_id,admin=u.role==='admin',accountant=u.role==='accountant',teacher=u.role==='teacher',office=admin||accountant;
 const need=(v,m='Inventory access is restricted to authorized school staff.')=>{if(!v)fail(403,m)};need(office||teacher);
 const ok=(data,status=200)=>({data,status}),op=(sql,...args)=>({sql,args});
 const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Karachi'}),page=100;
 const text=(v,label,min=1,max=300)=>{if(typeof v!=='string'||v.trim().length<min||v.trim().length>max)fail(400,label+' must be '+min+'–'+max+' characters.');return v.trim()};
 const id=(v,l='Record')=>text(v,l,1,160);
 const int=(v,l,min,max)=>{if(!Number.isSafeInteger(v)||v<min||v>max)fail(400,l+' must be a whole number between '+min+' and '+max+'.');return v};
 const day=v=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||isNaN(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v||v>today)fail(400,'Choose a valid date no later than today.');return v};
 const key=v=>{if(typeof v!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v))fail(400,'Unique request ID required.');return v.toLowerCase()};
 const offset=()=>{const v=params.get('offset')||'0';if(!/^\d{1,6}$/.test(v)||Number(v)>100000)fail(400,'Invalid page offset.');return Number(v)};
 const search=()=>text(params.get('q')||'','Search',0,100).toLowerCase();
 const audit=(kind,record)=>op('INSERT INTO audit VALUES(?,?,?,?,?,?)',uuid(),school,u.id,'inventory.'+kind,record,now());
 const kinds=['asset_register','asset_move','asset_damage','asset_repair_start','asset_repair_done','asset_lost','asset_recover','asset_retire','stock_register','stock_receive','stock_issue','stock_adjust_up','stock_adjust_down'];
 const billAccount={asset_register:['equipment','other-assets'],stock_receive:['supplies'],asset_repair_done:['maintenance']};
 const list=async(select,scope,args,o=offset(),order='')=>{const count=await db.one('SELECT COUNT(*) n'+scope,args);const rows=await db.all('SELECT '+select+scope+order+' LIMIT ? OFFSET ?',[...args,page,o]);return {total:count.n,offset:o,page_size:page,rows}};
 const teacherScope=teacher?" AND a.class_id IS NOT NULL AND EXISTS(SELECT 1 FROM teacher_classes t WHERE t.school_id=a.school_id AND t.class_id=a.class_id AND t.user_id=?) AND a.state NOT IN('lost','retired')":'';
 const getRequest=async rid=>{need(office);const r=await db.one('SELECT * FROM inv_request_status WHERE school_id=? AND id=?',[school,rid]);if(!r)fail(404,'Inventory request not found.');return r};
 if(path==='/api/inventory'&&method==='GET'){
  const tab=params.get('tab')||'assets',q=search(),o=offset();
  if(teacher&&tab!=='assets')fail(403,'Teachers can view allocated classroom assets only.');
  if(tab==='assets'){
   const state=params.get('state')||'';if(state&&!['active','maintenance','damaged','lost','retired'].includes(state))fail(400,'Invalid asset state.');
   const scope=' FROM inv_asset_state a LEFT JOIN classes c ON c.school_id=a.school_id AND c.id=a.class_id WHERE a.school_id=?'+teacherScope+(state?' AND a.state=?':'')+" AND instr(lower(a.code||' '||a.name||' '||a.category),?)>0",args=[school,...(teacher?[u.id]:[]),...(state?[state]:[]),q];
   const fields=teacher?'a.id,a.code,a.name,a.category,a.location,a.class_id,a.state,c.grade,c.section':'a.*,c.grade,c.section';
   const stats=await db.one("SELECT COUNT(*) total,COALESCE(SUM(a.state='active'),0) active,COALESCE(SUM(a.state='maintenance' OR a.state='damaged'),0) attention,COALESCE(SUM(a.state='lost' OR a.state='retired'),0) inactive FROM inv_asset_state a WHERE a.school_id=?"+teacherScope,[school,...(teacher?[u.id]:[])]);
   return ok({tab,stats,...await list(fields,scope,args,o,' ORDER BY a.code COLLATE NOCASE,a.id')});
  }
  if(tab==='stock'){
   const low=params.get('low')==='1',scope=" FROM inv_stock_state a WHERE a.school_id=?"+(low?' AND a.on_hand<=a.reorder_level':'')+" AND instr(lower(a.code||' '||a.name||' '||a.category),?)>0",args=[school,q];
   const stats=await db.one('SELECT COUNT(*) total,COALESCE(SUM(on_hand<=reorder_level),0) low,COALESCE(SUM(on_hand=0),0) empty FROM inv_stock_state WHERE school_id=?',[school]);
   return ok({tab,stats,...await list('a.*',scope,args,o,' ORDER BY a.code COLLATE NOCASE,a.id')});
  }
  if(tab==='requests'){
   const status=params.get('status')||'';if(status&&!['pending','approved','rejected','withdrawn'].includes(status))fail(400,'Invalid request status.');
   const scope=" FROM inv_request_status r LEFT JOIN inv_requests root ON root.school_id=r.school_id AND root.id=r.target_id JOIN users u ON u.school_id=r.school_id AND u.id=r.created_by WHERE r.school_id=?"+(status?' AND r.status=?':'')+" AND instr(lower(COALESCE(r.code,root.code,'')||' '||COALESCE(r.name,root.name,'')||' '||r.kind),?)>0";
   return ok({tab,...await list('r.id,r.kind,r.status,r.event_on,r.quantity,r.amount,r.created_by,r.created_at,u.name AS author,COALESCE(r.code,root.code) AS item_code,COALESCE(r.name,root.name) AS item_name',scope,[school,...(status?[status]:[]),q],o," ORDER BY r.status<>'pending',r.created_at DESC,r.id")});
  }
  if(tab==='purchases'){
   const scope=" FROM inv_bill_capacity b WHERE b.school_id=? AND instr(lower(b.reference||' '||b.supplier||' '||b.account),?)>0",stats=await db.one('SELECT COUNT(*) bills,COALESCE(SUM(net_amount),0) net,COALESCE(SUM(allocated),0) allocated,COALESCE(SUM(allocated>net_amount),0) exceptions FROM inv_bill_capacity WHERE school_id=?',[school]);
   return ok({tab,stats,...await list('b.*,b.net_amount-b.allocated AS available',scope,[school,q],o,' ORDER BY b.posted_on DESC,b.id')});
  }
  fail(400,'Invalid inventory workspace.');
 }
 if(path==='/api/inventory/bills'&&method==='GET'){
  need(office);const kind=params.get('kind'),accounts=billAccount[kind];if(!accounts)fail(400,'Invalid invoice allocation type.');
  return ok(await list('b.*,b.net_amount-b.allocated AS available'," FROM inv_bill_capacity b WHERE school_id=? AND net_amount>allocated AND account IN("+accounts.map(()=>'?').join(',')+") AND instr(lower(reference||' '||supplier),?)>0",[school,...accounts,search()],offset(),' ORDER BY posted_on DESC,id'));
 }
 const itemPath=path.match(/^\/api\/inventory\/items\/([^/]+)$/);
 if(itemPath&&method==='GET'){
  need(office);const target=itemPath[1];
  const item=await db.one('SELECT a.*,c.grade,c.section FROM inv_asset_state a LEFT JOIN classes c ON c.school_id=a.school_id AND c.id=a.class_id WHERE a.school_id=? AND a.id=?',[school,target])||await db.one('SELECT * FROM inv_stock_state WHERE school_id=? AND id=?',[school,target]);
  if(!item)fail(404,'Inventory item not found.');
  const history=await list('a.id,a.kind,a.event_on,a.quantity,a.amount,a.bill_id,a.location,a.class_id,a.reason,a.approved_at,u.name AS reviewer,c.grade,c.section,b.reference AS invoice_reference'," FROM inv_approved a JOIN users u ON u.school_id=a.school_id AND u.id=a.approved_by LEFT JOIN classes c ON c.school_id=a.school_id AND c.id=a.class_id LEFT JOIN finance_operations b ON b.school_id=a.school_id AND b.id=a.bill_id WHERE a.school_id=? AND (a.id=? OR a.target_id=?)",[school,target,target],offset(),' ORDER BY a.approval_order DESC');
  return ok({item,history});
 }
 const requestPath=path.match(/^\/api\/inventory\/requests\/([^/]+)$/);
 if(requestPath&&method==='GET'){
  const r=await getRequest(requestPath[1]);const root=r.target_id?await db.one('SELECT code,name FROM inv_requests WHERE school_id=? AND id=?',[school,r.target_id]):null;
  const bill=r.bill_id?await db.one('SELECT *,net_amount-allocated AS available FROM inv_bill_capacity WHERE school_id=? AND id=?',[school,r.bill_id]):null;
  const section=r.class_id?await db.one('SELECT grade,section FROM classes WHERE school_id=? AND id=?',[school,r.class_id]):null;
  return ok({request:r,root,bill,section,valid:r.status==='pending'?!!await db.one('SELECT 1 FROM inv_valid_requests WHERE school_id=? AND id=?',[school,r.id]):null});
 }
 if(path==='/api/inventory/requests'&&method==='POST'){
  need(office);const b=await readBody(),kind=b.kind;if(!kinds.includes(kind))fail(400,'Choose a valid inventory operation.');
  const requestKey=key(b.request_id),register=kind.endsWith('_register'),stock=kind.startsWith('stock_'),loc=['asset_register','asset_move','stock_issue'].includes(kind),movement=stock&&!register;
  let code=null,name=null,category=null,unit=null,reorder_level=null,location=null,class_id=null,target_id=null,expected_revision=null,bill_id=null,amount=0,quantity=0;
  if(register){code=text(b.code,'Asset tag or SKU',1,40).toUpperCase();if(!/^[A-Z0-9][A-Z0-9._-]*$/.test(code))fail(400,'Use letters, numbers, dots, underscores or hyphens in the code.');name=text(b.name,'Name',2,100);category=text(b.category,'Category',2,60);if(stock){unit=text(b.unit,'Unit',1,24);reorder_level=int(b.reorder_level,'Reorder level',0,1000000)}}
  else {target_id=id(b.target_id,'Item');expected_revision=id(b.expected_revision,'Item revision')}
  if(loc){location=b.location;if(!['classroom','office','store','lab','common','workshop','other'].includes(location))fail(400,'Choose a location.');if(location==='classroom')class_id=id(b.class_id,'Class');}
  if(movement)quantity=int(b.quantity,'Quantity',1,1000000);
  if(billAccount[kind]&&b.bill_id){bill_id=id(b.bill_id,'Supplier invoice');amount=int(b.amount,'Invoice allocation (PKR)',1,100000000)}else if(kind==='stock_receive')fail(400,'Purchased stock must reference an approved supplies invoice.');
  else if(b.amount!=null&&b.amount!==0)fail(400,'A monetary allocation requires an approved supplier invoice.');
  const event_on=day(b.event_on),reason=text(b.reason,'Reason',3,300),payload={kind,target_id,expected_revision,code,name,category,unit,reorder_level,location,class_id,quantity,amount,bill_id,event_on,reason};
  const previous=await db.one('SELECT * FROM inv_requests WHERE school_id=? AND request_key=?',[school,requestKey]);
  if(previous){if(previous.created_by===u.id&&Object.entries(payload).every(([k,v])=>previous[k]===v))return ok({id:previous.id,replayed:true});fail(409,'Request identifier was already used with different details.')}
  if(target_id){const r=await db.one('SELECT revision,last_event_on FROM '+(stock?'inv_stock_state':'inv_asset_state')+' WHERE school_id=? AND id=?',[school,target_id]);if(!r)fail(404,'Inventory item not found.');if(r.revision!==expected_revision||event_on<r.last_event_on)fail(409,'The item changed or the date precedes its latest event. Refresh and submit again.')}
  if(class_id&&!await db.one('SELECT 1 FROM classes WHERE school_id=? AND id=?',[school,class_id]))fail(404,'Class not found.');
  if(bill_id){const bill=await db.one('SELECT * FROM inv_bill_capacity WHERE school_id=? AND id=?',[school,bill_id]);if(!bill||!billAccount[kind].includes(bill.account)||bill.posted_on>event_on||bill.net_amount-bill.allocated<amount)fail(409,'Invoice is unavailable, wrong type, later than the event, or has insufficient unallocated value.')}
  if(register&&await db.one("SELECT 1 FROM inv_request_status WHERE school_id=? AND kind=? AND code=? COLLATE NOCASE AND status IN('pending','approved')",[school,kind,code]))fail(409,'This inventory code is already registered or pending.');
  const rid=uuid();await db.batch([op('INSERT INTO inv_requests VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',rid,school,requestKey,...Object.values(payload),u.id,now()),audit('requested',rid)]);
  return ok({id:rid,status:'pending'},201);
 }
 const decisionPath=path.match(/^\/api\/inventory\/requests\/([^/]+)\/decision$/);
 if(decisionPath&&method==='POST'){
  const r=await getRequest(decisionPath[1]),b=await readBody(),decision=b.decision,reason=text(b.reason,'Decision reason',3,300);
  if(!['approved','rejected','withdrawn'].includes(decision))fail(400,'Choose a valid decision.');
  need(decision==='withdrawn'?r.created_by===u.id:admin&&(decision!=='approved'||r.created_by!==u.id||soleAdmin(u)),'Approval requires an administrator different from the author; only an author can withdraw.');
  const prior=await db.one('SELECT * FROM inv_decisions WHERE school_id=? AND request_id=?',[school,r.id]);
  if(prior){if(prior.decision===decision&&prior.reason===reason&&prior.actor_id===u.id)return ok({id:r.id,replayed:true});fail(409,'This request already has a final decision.')}
  if(r.status!=='pending')fail(409,'Request is no longer pending.');
  if(decision==='approved'&&!await db.one('SELECT 1 FROM inv_valid_requests WHERE school_id=? AND id=?',[school,r.id]))fail(409,'The item, author, stock or invoice changed. Reject this request and prepare a current one.');
  await db.batch([op('INSERT INTO inv_decisions VALUES(?,?,?,?,?,?)',school,r.id,decision,reason,u.id,now()),audit(decision,r.id)]);return ok({id:r.id,status:decision},201);
 }
 fail(404,'Inventory route not found.');
}

