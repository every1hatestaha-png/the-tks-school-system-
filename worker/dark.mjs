// Derives the dark appearance of style.css, so colours are written once. design.css is written for both by hand.
// Backgrounds become dark surfaces, text and borders become light, and coloured fills with white text stay.
const hsl=hex=>{let h=hex.slice(1);if(h.length<5)h=[...h].map(c=>c+c).join('');const [r,g,b]=[0,2,4].map(i=>parseInt(h.slice(i,i+2),16)/255),a=h.length>6?parseInt(h.slice(6,8),16)/255:1,x=Math.max(r,g,b),n=Math.min(r,g,b),l=(x+n)/2,d=x-n,s=d?d/(1-Math.abs(2*l-1)):0;return [d?((x===r?(g-b)/d+6:x===g?(b-r)/d+2:(r-g)/d+4)*60)%360:0,s,l,a]};
const css=(h,s,l,a)=>`hsl(${Math.round(h)} ${Math.round(s*100)}% ${Math.round(l*100)}%${a<1?' / '+a.toFixed(2):''})`;
const surface=(h,s,l,a)=>l>.6?css(s<.05?218:h,Math.min(s,.3),.12+(1-l)*.55,a):l>.3?css(h,s,l*.95,a):css(h,s,Math.max(l,.2),a);
const text=(h,s,l,a)=>l>.7?css(h,s,l,a):css(h,Math.min(s,.75),Math.min(.94,.93-l*.45),a);
const line=(h,s,l,a)=>l>.6?css(s<.05?218:h,Math.min(s,.25),.24,a):css(h,s,Math.max(l,.45),a);
export function darkFrom(source){
 const src=source.replace(/\/\*[\s\S]*?\*\//g,'');let i=0;
 const convert=body=>body.split(';').map(d=>{const at=d.indexOf(':');if(at<0)return '';const p=d.slice(0,at).trim(),v=d.slice(at+1);if(!/#[0-9a-f]{3,8}\b|\bwhite\b/i.test(v)||p.startsWith('--'))return '';
  const how=/^background/.test(p)?surface:/^(color|fill|stroke|caret-color)$/.test(p)?text:/^(border|outline)/.test(p)?line:null;if(!how)return '';
  return p+':'+v.replace(/\bwhite\b/gi,'#ffffff').replace(/#[0-9a-f]{3,8}\b/gi,c=>how(...hsl(c)))}).filter(Boolean).join(';');
 const rules=()=>{let out='';for(;;){const open=src.indexOf('{',i),close=src.indexOf('}',i);if(close>=0&&(open<0||close<open)){i=close+1;return out}if(open<0)return out;const head=src.slice(i,open).trim();i=open+1;
  if(head.startsWith('@')){const inner=/^@(media|supports)/.test(head)?rules():(rules(),'');if(inner&&!/print/.test(head))out+=head+'{'+inner+'}';continue}
  const end=src.indexOf('}',i),body=convert(src.slice(i,end));i=end+1;if(body&&!/\.doc|print|\.panel-hero \.primary/.test(head))out+=head+'{'+body+'}'}};
 return '@media screen and (prefers-color-scheme:dark){'+rules()+'}';
}
