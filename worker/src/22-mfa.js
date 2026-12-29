// Time-based one-time passwords (RFC 6238: SHA-1, 6 digits, 30 seconds) and single-use recovery codes.
const mfaRequiredRoles=['admin','accountant'],mfaRequired=role=>mfaRequiredRoles.includes(role);
const mfaAlphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function mfaEncode(bytes){let bits='',out='';for(const b of bytes)bits+=b.toString(2).padStart(8,'0');for(let i=0;i<bits.length;i+=5)out+=mfaAlphabet[parseInt(bits.slice(i,i+5).padEnd(5,'0'),2)];return out}
function mfaDecode(text){let bits='';for(const c of text)bits+=mfaAlphabet.indexOf(c).toString(2).padStart(5,'0');return Uint8Array.from(bits.slice(0,bits.length-bits.length%8).match(/.{8}/g),x=>parseInt(x,2))}
export async function mfaCode(secret,step){
 const key=await crypto.subtle.importKey('raw',mfaDecode(secret),{name:'HMAC',hash:'SHA-1'},false,['sign']),message=new DataView(new ArrayBuffer(8));
 message.setUint32(0,Math.floor(step/4294967296));message.setUint32(4,step%4294967296);
 const mac=new Uint8Array(await crypto.subtle.sign('HMAC',key,message.buffer)),at=mac[19]&15;
 return String((((mac[at]&127)<<24)|(mac[at+1]<<16)|(mac[at+2]<<8)|mac[at+3])%1000000).padStart(6,'0');
}
// Accept one step either side for clock drift. The caller must store the step to stop replay.
async function mfaMatch(secret,code,at=Date.now()){const step=Math.floor(at/30000);let found=0;for(const s of [step-1,step,step+1])if(await mfaCode(secret,s)===code)found=s;return found}
const mfaNormalize=v=>typeof v==='string'?v.replace(/[\s-]/g,'').toLowerCase():'';
async function mfaConsume(db,credentials,userId,input){
 const code=mfaNormalize(input);
 if(/^\d{6}$/.test(code)){
  const f=await one(db,'SELECT secret_sealed FROM mfa_factors WHERE user_id=? AND confirmed_at IS NOT NULL',[userId]);if(!f)return false;
  const step=await mfaMatch(await credentials.open(f.secret_sealed),code);if(!step)return false;
  return !!(await run(db,'UPDATE mfa_factors SET last_step=? WHERE user_id=? AND confirmed_at IS NOT NULL AND last_step<?',[step,userId,step])).meta?.changes;
 }
 if(/^[a-f0-9]{16}$/.test(code))return !!(await run(db,'DELETE FROM mfa_recovery_codes WHERE user_id=? AND code_hash=?',[userId,await credentials.bucket('recovery:'+userId+':'+code)])).meta?.changes;
 return false;
}
async function mfaRecoverySet(credentials,userId,at){
 const codes=Array.from({length:8},()=>credentials.generate().slice(0,16));
 return {codes:codes.map(c=>c.match(/.{4}/g).join('-')),ops:[{sql:'DELETE FROM mfa_recovery_codes WHERE user_id=?',args:[userId]},...await Promise.all(codes.map(async c=>({sql:'INSERT INTO mfa_recovery_codes VALUES(?,?,?)',args:[userId,await credentials.bucket('recovery:'+userId+':'+c),at]})))]};
}
async function mfaApi({db,u,path,method,readBody,token,credentials,rateCheck}){
 if(!path.startsWith('/api/account/mfa/'))return null;
 if(method!=='POST')fail(405,'Unsupported method.');
 const b=await readBody(),at=now(),write=ops=>db.batch(ops.map(x=>stmt(db,x.sql,x.args))),log=event=>({sql:'INSERT INTO audit VALUES(?,?,?,?,?,?)',args:[uuid(),u.school_id,u.id,event,u.id,at]});
 const factor=await one(db,'SELECT secret_sealed,confirmed_at FROM mfa_factors WHERE user_id=?',[u.id]);
 const password=async()=>{await rateCheck();const r=await one(db,'SELECT password_hash FROM users WHERE id=? AND active=1',[u.id]);if(typeof b.current_password!=='string'||b.current_password.length>128||!await credentials.verify(b.current_password,r?.password_hash))fail(403,'Current password is incorrect.')};
 if(path==='/api/account/mfa/start'){
  if(factor?.confirmed_at)fail(409,'Two-step sign-in is already on.');
  await password();const secret=mfaEncode(crypto.getRandomValues(new Uint8Array(20))),label=encodeURIComponent('TKS ERP:'+u.email);
  await write([{sql:'INSERT INTO mfa_factors VALUES(?,?,0,?,NULL) ON CONFLICT(user_id) DO UPDATE SET secret_sealed=excluded.secret_sealed,last_step=0,created_at=excluded.created_at WHERE mfa_factors.confirmed_at IS NULL',args:[u.id,await credentials.seal(secret),at]}]);
  return {secret,uri:'otpauth://totp/'+label+'?secret='+secret+'&issuer='+encodeURIComponent('TKS ERP')};
 }
 if(path==='/api/account/mfa/confirm'){
  if(!factor||factor.confirmed_at)fail(409,'Start two-step setup again.');
  await rateCheck();const step=/^\d{6}$/.test(mfaNormalize(b.code))?await mfaMatch(await credentials.open(factor.secret_sealed),mfaNormalize(b.code)):0;
  if(!step)fail(400,'That code is not correct. Check the phone clock and use the newest code.');
  const set=await mfaRecoverySet(credentials,u.id,at);
  const rs=await write([{sql:'UPDATE mfa_factors SET confirmed_at=?,last_step=? WHERE user_id=? AND confirmed_at IS NULL AND secret_sealed=?',args:[at,step,u.id,factor.secret_sealed]},...set.ops,{sql:'DELETE FROM sessions WHERE user_id=? AND token_hash<>?',args:[u.id,token]},log('account.mfa_enabled')]);
  if(!rs[0].meta?.changes)fail(409,'Start two-step setup again.');
  return {ok:true,recovery_codes:set.codes};
 }
 if(path==='/api/account/mfa/recovery-codes'){
  if(!factor?.confirmed_at)fail(409,'Turn on two-step sign-in first.');
  await password();if(!await mfaConsume(db,credentials,u.id,b.code))fail(403,'That code is not correct or was already used.');
  const set=await mfaRecoverySet(credentials,u.id,at);await write([...set.ops,log('account.mfa_recovery_replaced')]);return {ok:true,recovery_codes:set.codes};
 }
 fail(404,'Account security route not found.');
}
