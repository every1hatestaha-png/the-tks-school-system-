// Staging credentials: peppered native PBKDF2, separate random salts.
// Production integration must replace password-only access with organization SSO/MFA.
const enc=new TextEncoder();
const hex=a=>Array.from(new Uint8Array(a),x=>x.toString(16).padStart(2,'0')).join('');
const unhex=h=>Uint8Array.from(h.match(/../g),x=>parseInt(x,16));
const randomHex=n=>hex(crypto.getRandomValues(new Uint8Array(n)));
const tokenDigest=async v=>hex(await crypto.subtle.digest('SHA-256',enc.encode(v)));
export function credentialProvider(pepper){
 if(typeof pepper!=='string'||pepper.length<64)throw Error('Missing authentication secret');
 const key=crypto.subtle.importKey('raw',enc.encode(pepper),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const derive=async(p,salt)=>{
  const material=await crypto.subtle.sign('HMAC',await key,enc.encode(p));
  const k=await crypto.subtle.importKey('raw',material,'PBKDF2',false,['deriveBits']);
  return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:unhex(salt),iterations:100000},k,256));
 };
 // Sealed values depend on AUTH_PEPPER: changing it makes stored MFA secrets unreadable.
 const sealing=(async()=>crypto.subtle.importKey('raw',await crypto.subtle.sign('HMAC',await key,enc.encode('mfa-seal-v1')),'AES-GCM',false,['encrypt','decrypt']))();
 return {generate:()=>randomHex(24),hash:async p=>{const salt=randomHex(16);return 'pbkdf2v1:'+salt+':'+await derive(p,salt)},verify:async(p,stored)=>{
  const parsed=/^pbkdf2v1:([a-f0-9]{32}):([a-f0-9]{64})$/.exec(stored||'');
  const result=await derive(p,parsed?.[1]||'0'.repeat(32)),expected=parsed?.[2]||'0'.repeat(64);let diff=0;
  for(let i=0;i<64;i++)diff|=result.charCodeAt(i)^expected.charCodeAt(i);
  return !!parsed&&diff===0;
 },bucket:async v=>hex(await crypto.subtle.sign('HMAC',await key,enc.encode(v))),
  seal:async v=>{const iv=randomHex(12);return 'v1:'+iv+':'+hex(await crypto.subtle.encrypt({name:'AES-GCM',iv:unhex(iv)},await sealing,enc.encode(v)))},
  open:async v=>{const [,iv,data]=v.split(':');return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:unhex(iv)},await sealing,unhex(data)))}};
}

