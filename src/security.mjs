import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
export const hashToken = t=>createHash('sha256').update(t).digest('hex');
export function hashPassword(password){
 const salt=randomBytes(16).toString('hex'),hash=scryptSync(password,salt,64).toString('hex');return salt+':'+hash;
}
export function checkPassword(password,stored){try{const [salt,hash]=stored.split(':');return timingSafeEqual(scryptSync(password,salt,64),Buffer.from(hash,'hex'))}catch{return false}}
export const makeToken=()=>randomBytes(32).toString('base64url');
const cookieName='tks_session';
export function tokenFromHeaders(req){const v=req.headers.cookie?.split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='));return v?.slice(cookieName.length+1)||''}
export function cookie(token,secure,maxAge=28800){return cookieName+'='+token+'; HttpOnly; SameSite=Strict; Path=/; Max-Age='+maxAge+(secure?'; Secure':'')}
export function sessionUser(db,req){const raw=tokenFromHeaders(req);if(!raw||raw.length>128)return null;return db.prepare('SELECT u.id,u.school_id,u.name,u.email,u.role,u.student_id FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.active=1').get(hashToken(raw),Date.now())||null}
export function sameOrigin(req){
 // Browser JSON mutations must originate from this exact host. CSRF-resilient cookie plus strict origin.
 const o=req.headers.origin;if(!o)return true;
 try{return new URL(o).host===req.headers.host && ['http:','https:'].includes(new URL(o).protocol)}catch{return false}
}
