// Schools with one administrator: what the administrator does takes effect at once.
// The request and the decision are both still written, so the records look the same as with two people
// and the log shows who did it. Accountants and teachers still send their requests to the administrator.
const soleAdmin=u=>u.role==='admin'&&!!u.single_admin;
// With a director, money waits for the director. The administrator's daily work still takes effect at once.
const moneyAdmin=u=>u.role==='admin'&&(!u.has_director||!!u.is_director);
const ownDecision='Entered and approved by the administrator';
/** @type {{match:RegExp,table?:string,decisions?:string,link?:string,path:string,undo:string,approve?:string,always?:boolean,money?:boolean}[]} */
const ownRequests=[
 {match:/^\/api\/finance\/approvals$/,table:'finance_approval_requests',decisions:'finance_approval_decisions',link:'request_id',path:'/api/finance/approvals/',undo:'rejected',money:true},
 {match:/^\/api\/hr\/leave$/,table:'hr_leave_requests',decisions:'hr_leave_decisions',link:'request_id',path:'/api/hr/leave/',undo:'rejected'},
 {match:/^\/api\/inventory\/requests$/,table:'inv_requests',decisions:'inv_decisions',link:'request_id',path:'/api/inventory/requests/',undo:'withdrawn'},
 {match:/^\/api\/comms\/messages$/,table:'comm_messages',decisions:'comm_decisions',link:'message_id',path:'/api/comms/messages/',undo:'rejected',approve:'published'},
 {match:/^\/api\/institution\/setup\/revisions$/,table:'institution_config_versions',decisions:'institution_config_decisions',link:'version_id',path:'/api/institution/setup/revisions/',undo:'withdrawn'},
 {match:/^\/api\/fees\/plans(\/[^/]+\/stop)?$/,path:'/api/fees/plans/',undo:'withdrawn',money:true},
 {match:/^\/api\/(exams\/[^/]+\/(submit|corrections)|attendance)$/,path:'/api/reviews/',undo:'withdrawn'},
 {match:/^\/api\/finance\/cash$/,path:'/api/finance/cash/',undo:'rejected',approve:'confirmed',always:true}
];
async function administratorDecides({req,db,u,business,guarded}){
 const url=new URL(req.url),method=req.method,money=moneyAdmin(u),rule=method==='POST'?ownRequests.find(r=>r.match.test(url.pathname)&&(money||!r.money)):null,headers=new Headers(req.headers);headers.delete('content-length');
 const post=(path,body)=>business(new Request(url.origin+path,{method:'POST',headers,body:JSON.stringify(body)}));
 let request=req;
 if(rule?.table){
  // A request that was turned back can be sent again from the same form, so it needs a new identifier.
  const sent=await body(req);
  if(typeof sent?.request_id==='string'&&await one(db,'SELECT 1 FROM '+rule.table+' r JOIN '+rule.decisions+' d ON d.school_id=r.school_id AND d.'+rule.link+"=r.id WHERE r.school_id=? AND r.request_key=? AND r.created_by=? AND d.decision IN('rejected','withdrawn')",[u.school_id,sent.request_id.toLowerCase(),u.id]))sent.request_id=uuid();
  request=new Request(req.url,{method,headers,body:JSON.stringify(sent)});
 }
 const since=now(),response=await business(request);if(response.status>=300)return response;
 const data=await response.clone().json().catch(()=>null);if(!data||typeof data!=='object')return response;
 const done=(extra={})=>{const {pending_approval,...rest}=data;return json(response.status,{...rest,...extra,applied:true})};
 if(rule){
  if(!money&&rule.always&&data.difference)return response;
  const id=data.version?data.version.status==='pending'?data.version.id:null:data.id;
  if(!id||(!rule.table&&!rule.always&&!data.pending_approval))return response;
  if(data.replayed&&rule.decisions&&await one(db,'SELECT 1 FROM '+rule.decisions+' WHERE school_id=? AND '+rule.link+'=?',[u.school_id,id]))return response;
  const target=rule.path+encodeURIComponent(id)+'/decision',approve=rule.approve||'approved';let decided;
  try{decided=await post(target,{decision:approve,reason:ownDecision});if(decided.status>=300)throw new Bad(decided.status,(await decided.json()).error)}
  catch(e){
   // Nothing was posted. Close the request too, so it does not stay in the list as unfinished work.
   await post(target,{decision:rule.undo,reason:'Not applied, the details were refused'}).catch(()=>{});
   throw e;
  }
  const result=await decided.json();return done(result.version?{version:result.version}:{status:result.status||approve});
 }
 // The director's approval is enough for a new login, so no separate code has to be passed on.
 if(data.activation_code){const id=url.pathname.split('/')[3];await guarded([stmt(db,'DELETE FROM account_activations WHERE user_id=(SELECT target_id FROM control_requests WHERE school_id=? AND id=?)',[u.school_id,id])]);const {activation_code,...rest}=data;return json(response.status,rest)}
 if(!money)return response;
 // Concessions, tuition and staff accounts: one call can raise several requests, for example a bulk admission.
 if(!data.pending_approval&&!/^\/api\/(admin\/batches|students|classes|controls)/.test(url.pathname))return response;
 const waiting=await all(db,"SELECT id,kind,target_id FROM control_status WHERE school_id=? AND created_by=? AND status='pending' AND created_at>=? ORDER BY created_at,id",[u.school_id,u.id,since]);if(!waiting.length)return response;
 const people=waiting.filter(r=>r.kind.startsWith('account_')),amounts=waiting.filter(r=>!r.kind.startsWith('account_'));
 const settle=async(path,body,ids)=>{try{const r=await post(path,body);if(r.status>=300)throw new Bad(r.status,(await r.json()).error)}catch(e){for(const id of ids)await post('/api/controls/'+id+'/decision',{decision:'withdrawn',reason:'Not applied, the details were refused'}).catch(()=>{});throw e}};
 for(const r of people){
  await settle('/api/controls/'+r.id+'/decision',{decision:'approved',reason:ownDecision},[r.id]);
  // The activation code proves that two people agreed. With one administrator the temporary password is enough.
  await guarded([stmt(db,'DELETE FROM account_activations WHERE user_id=?',[r.target_id])]);
 }
 for(let i=0;i<amounts.length;i+=50){const ids=amounts.slice(i,i+50).map(r=>r.id);await settle('/api/controls/decisions',{ids,decision:'approved',reason:ownDecision},ids)}
 return done();
}
