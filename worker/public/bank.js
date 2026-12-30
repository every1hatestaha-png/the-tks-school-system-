// Reads a bank statement saved as CSV. Everything happens in the browser; only the checked lines are sent to the school server.
// Amounts are kept in paisa until the end. The ledger holds whole rupees, so each line becomes the change in the rounded balance.
(root=>{
 const MONTHS=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
 function decode(buffer){
  const b=new Uint8Array(buffer),as=(t,o)=>new TextDecoder(t,o).decode(b);
  if(b[0]===0x50&&b[1]===0x4b||b[0]===0xd0&&b[1]===0xcf)throw Error('This is an Excel file. Open it in Excel, choose Save As, and pick CSV.');
  if(b[0]===0x25&&b[1]===0x50&&b[2]===0x44&&b[3]===0x46)throw Error('This is a PDF. Download the statement as CSV or Excel from your bank.');
  if(b[0]===0xff&&b[1]===0xfe)return as('utf-16le');if(b[0]===0xfe&&b[1]===0xff)return as('utf-16be');
  try{return as('utf-8',{fatal:true})}catch{return as('windows-1252')}
 }
 function split(text,sep){
  const rows=[];let row=[],cell='',quoted=false;
  for(let i=0;i<text.length;i++){const c=text[i];
   if(quoted){if(c!=='"')cell+=c;else if(text[i+1]==='"'){cell+='"';i++}else quoted=false}
   else if(c==='"'&&!cell.trim()){quoted=true;cell=''}
   else if(c===sep){row.push(cell);cell=''}
   else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);rows.push(row);row=[];cell=''}
   else cell+=c}
  if(quoted)throw Error('The file ends inside a quoted value. Download it again.');
  if(cell||row.length){row.push(cell);rows.push(row)}
  return rows.map(r=>r.map(c=>c.replace(/\s+/g,' ').trim())).filter(r=>r.some(Boolean));
 }
 function parse(text){
  const clean=text.replace(/^\ufeff/,''),wide=[',',';','\t','|'].map(s=>{const r=split(clean,s);return [r.filter(x=>x.length>=3).length,r]}).sort((a,b)=>b[0]-a[0])[0];
  if(!wide[0])throw Error('No table was found in this file. Save the statement as CSV and try again.');
  return wide[1];
 }
 // Returns paisa, null for an empty cell, or NaN when the cell is not an amount.
 function amount(v){
  let s=String(v??'').trim();if(!s||/^[-–—]+$/.test(s))return null;
  let sign=1;const side=s.match(/\b(cr|dr)\.?$/i);if(side){if(/dr/i.test(side[1]))sign=-1;s=s.slice(0,side.index).trim()}
  if(/^\(.*\)$/.test(s)){sign=-1;s=s.slice(1,-1)}
  s=s.replace(/^(pkr|rs\.?)/i,'').replace(/[\s,']/g,'').replace(/^(pkr|rs\.?)/i,'').replace(/−/g,'-');if(/^\d.*-$/.test(s))s='-'+s.slice(0,-1);
  if(!/^[+-]?(\d+(\.\d{0,4})?|\.\d{1,4})$/.test(s))return NaN;
  return sign*Math.round(Number(s)*100);
 }
 const iso=(y,m,d)=>{y=y<100?2000+y:y;const x=new Date(Date.UTC(y,m-1,d));return x.getUTCFullYear()===y&&x.getUTCMonth()===m-1&&x.getUTCDate()===d?x.toISOString().slice(0,10):null};
 function date(v,order='dmy'){
  const s=String(v??'').trim();let m=s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/);if(m)return iso(+m[1],+m[2],+m[3]);
  m=s.match(/^(\d{1,2})[-/. ]?([a-z]{3,9})[-/., ]*(\d{4}|\d{2})(?:[T\s].*)?$/i);if(m){const n=MONTHS.indexOf(m[2].slice(0,3).toLowerCase());return n<0?null:iso(+m[3],n+1,+m[1])}
  m=s.match(/^([a-z]{3,9})[-/. ](\d{1,2})[-/., ]+(\d{4}|\d{2})(?:[T\s].*)?$/i);if(m){const n=MONTHS.indexOf(m[1].slice(0,3).toLowerCase());return n<0?null:iso(+m[3],n+1,+m[2])}
  m=s.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4}|\d{2})(?:[T\s].*)?$/);if(m)return order==='mdy'?iso(+m[3],+m[1],+m[2]):iso(+m[3],+m[2],+m[1]);
  return null;
 }
 const KINDS=[['date',/\bdate\b/i],['balance',/balance/i],['debit',/debit|withdraw|paid out|payments?\b|\bdr\b/i],['credit',/credit|deposit|paid in|receipts?\b|\bcr\b/i],['amount',/amount/i],['ref',/ref|cheque|chq|instrument|transaction id|trx|stan/i],['text',/desc|narration|particular|details|remarks|transaction/i]];
 // Banks print the account name and address above the table, so the heading is the first row naming a date and an amount.
 function detect(rows){
  let best=-1,cols={};
  for(let i=0;i<Math.min(rows.length,60);i++){const c={};rows[i].forEach((h,n)=>{if(h.length>40)return;const k=KINDS.find(([k,p])=>!(k in c)&&p.test(h));if(k)c[k[0]]=n});
   if('date' in c&&('amount' in c||'debit' in c||'credit' in c)&&Object.keys(c).length>=3){best=i;cols=c;break}}
  if('debit' in cols&&'credit' in cols)delete cols.amount;else if('amount' in cols){delete cols.debit;delete cols.credit}
  const order=(()=>{if(best<0)return 'dmy';let first=0,second=0;for(const r of rows.slice(best+1)){const m=(r[cols.date]||'').match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ]\d/);if(m){first=Math.max(first,+m[1]);second=Math.max(second,+m[2])}}return second>12&&first<=12?'mdy':'dmy'})();
  return {header:best,cols,order};
 }
 const whole=p=>Math.floor((p+50)/100);
 // Turns the table into lines for one month. "problems" stop the import; "notes" only explain what was done.
 function read(rows,{header,cols,order='dmy'},month,typed={}){
  const has=k=>Number.isInteger(cols[k])&&cols[k]>=0,problems=[],notes=[],all=[];let skipped=0;
  if(!has('date'))problems.push('Choose the date column.');if(!has('amount')&&!(has('debit')&&has('credit')))problems.push('Choose one amount column, or both the money out and money in columns.');
  if(problems.length)return {problems,notes,lines:[]};
  rows.slice(header+1).forEach((r,i)=>{
   const at='Row '+(header+2+i),on=date(r[cols.date],order),out=has('amount')?null:amount(r[cols.debit]),into=has('amount')?null:amount(r[cols.credit]),one=has('amount')?amount(r[cols.amount]):null;
   if(!on){if([out,into,one].some(x=>x)&&r[cols.date]&&!/total|balance|opening|closing|brought|carried/i.test(r[cols.date]))problems.push(at+': "'+r[cols.date].slice(0,30)+'" is not a date.');else skipped++;return}
   if([out,into,one].some(Number.isNaN)){problems.push(at+': the amount is not a number.');return}
   const paisa=has('amount')?one||0:(into||0)-Math.abs(out||0),bal=has('balance')?amount(r[cols.balance]):null;
   if(out&&into){problems.push(at+': it has both money in and money out.');return}
   if(Number.isNaN(bal)){problems.push(at+': the balance is not a number.');return}
   if(!paisa){skipped++;return}
   const words=[has('text')?r[cols.text]:'',has('ref')?r[cols.ref]:''].filter((x,n,a)=>x&&a.indexOf(x)===n).join(' · ');
   all.push({at,on,paisa,bal,words:words||'No description'});
  });
  if(!all.length)problems.push('No transactions were found below the heading.');
  // Some banks list the newest entry first.
  const balanced=all.length>0&&all.every(x=>x.bal!==null),fits=list=>list.every((x,n)=>!n||list[n-1].bal+x.paisa===x.bal);
  let list=all;
  if(balanced&&!fits(all)){const back=[...all].reverse();if(fits(back))list=back;else if(!problems.length){const n=all.findIndex((x,i)=>i&&all[i-1].bal+x.paisa!==x.bal);problems.push(all[n].at+': the balance does not follow from the row before it. Check the columns, or download the statement again.')}}
  else if(!balanced&&all.length>1&&all[0].on>all.at(-1).on)list=[...all].reverse();
  if(balanced&&list.some((x,n)=>n&&list[n-1].on>x.on))notes.push('Some dates are out of order. The bank order was kept.');
  const mine=list.filter(x=>x.on.startsWith(month+'-')),other=list.length-mine.length;
  if(list.length&&!mine.length)problems.push('This file has no transactions in '+month+'. It covers '+list.map(x=>x.on).sort()[0]+' to '+list.map(x=>x.on).sort().at(-1)+'.');
  if(other&&mine.length)notes.push('Transactions from other months left out: '+other+'.');
  if(skipped)notes.push('Rows without a transaction left out: '+skipped+'.');
  const typedPaisa=v=>{const p=amount(v);return p===null||Number.isNaN(p)?null:p};
  let opening=balanced&&mine.length?mine[0].bal-mine[0].paisa:typedPaisa(typed.opening);const known=opening!==null;opening??=0;
  let run=opening,rounded=0;const lines=[];
  for(const x of mine){const before=whole(run);run+=x.paisa;const rupees=whole(run)-before,exact=x.paisa===rupees*100;if(!exact)rounded++;if(rupees)lines.push({entry_on:x.on,amount:rupees,reference:(x.words.slice(0,exact?200:170)+(exact?'':' (bank: '+(x.paisa/100).toFixed(2)+')')).trim()})}
  if(rounded)notes.push('Amounts with paisa: '+rounded+'. The ledger uses whole rupees, so these were rounded. The bank amount is kept in the reference.');
  if(!known&&!problems.length)problems.push('Enter the opening balance. This file has no balance column.');
  const wanted=balanced?null:typedPaisa(typed.closing);
  if(!balanced&&known&&!problems.length){if(wanted===null)problems.push('Enter the closing balance.');else if(wanted!==run)problems.push('Opening balance plus these transactions gives '+(run/100).toFixed(2)+', not '+(wanted/100).toFixed(2)+'.')}
  if(lines.length>2000)problems.push('This month has '+lines.length+' lines. One statement can hold up to 2,000.');
  return {problems,notes,lines,opening:whole(opening),closing:whole(run),balanced,moneyIn:lines.reduce((n,l)=>n+Math.max(0,l.amount),0),moneyOut:lines.reduce((n,l)=>n+Math.max(0,-l.amount),0)};
 }
 root.tksBankReader={decode,parse,detect,read,amount,date};
})(globalThis);
