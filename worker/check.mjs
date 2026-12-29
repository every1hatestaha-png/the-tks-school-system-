// Lints and type checks worker/src as one file, the way it is deployed, and reports the original file and line.
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ESLint} from 'eslint';
import ts from 'typescript';
const root=fileURLToPath(new URL('../',import.meta.url));
export async function check(change=(name,text)=>text){
 const src=join(root,'worker','src'),files=(await readdir(src)).filter(f=>/^\d\d-.*\.js$/.test(f)).sort(),starts=[],found=[];let joined='',line=1;
 for(const f of files){const text=change(f,await readFile(join(src,f),'utf8'));if(!text.endsWith('\n'))throw Error(f+' must end with a new line.');starts.push([line,f]);joined+=text;line+=text.split('\n').length-1}
 const where=n=>{const [start,f]=starts.findLast(([s])=>s<=n);return 'worker/src/'+f+':'+(n-start+1)},out=join(root,'dist','check','worker.mjs');
 await mkdir(join(root,'dist','check'),{recursive:true});await writeFile(out,joined);
 for(const r of await new ESLint({cwd:root}).lintFiles([out]))for(const m of r.messages)found.push(where(m.line)+':'+m.column+'  '+m.message+'  ('+(m.ruleId||'syntax')+')');
 const config=join(root,'worker','tsconfig.json'),parsed=ts.parseJsonConfigFileContent(ts.readConfigFile(config,ts.sys.readFile).config,ts.sys,join(root,'worker'));
 for(const d of [...parsed.errors,...ts.getPreEmitDiagnostics(ts.createProgram(parsed.fileNames,parsed.options))]){
  const at=d.file?.getLineAndCharacterOfPosition(d.start),text=ts.flattenDiagnosticMessageText(d.messageText,' ');
  found.push((at?d.file.fileName.endsWith('dist/check/worker.mjs')?where(at.line+1)+':'+(at.character+1):d.file.fileName+':'+(at.line+1):'types')+'  '+text+'  (TS'+d.code+')');
 }
 return found;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){const found=await check();if(found.length){console.error(found.join('\n')+'\n\n'+found.length+' problems in the Worker.');process.exit(1)}console.log('Worker lint and types: no problems.')}
