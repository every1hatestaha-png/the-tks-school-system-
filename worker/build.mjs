// Rebuilds the deployable Worker by joining worker/src in filename order and embedding worker/public.
// The modules share one scope, exactly as in the deployed bundle. Keep the numeric prefixes.
import {createHash} from 'node:crypto';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {darkFrom} from './dark.mjs';
const root=dirname(fileURLToPath(import.meta.url));
const text=f=>readFile(resolve(root,'public',f),'utf8');
const version=s=>createHash('sha256').update(s).digest('hex').slice(0,24);
export async function build(out=resolve(root,'../dist/worker.mjs')){
 const picture=async f=>({type:'image/png',base64:(await readFile(resolve(root,'public',f))).toString('base64')}),drawing=async f=>({type:'image/svg+xml; charset=utf-8',text:await text(f)}),logo=await drawing('logo.svg'),feather=await drawing('feather.svg');
 const app=(await text('app.js')).replaceAll('/logo.svg','/logo.svg?v='+version(logo.text)),base=await text('style.css'),css=base+'\n'+darkFrom(base)+'\n'+(await text('design.css')).replaceAll('/feather.svg','/feather.svg?v='+version(feather.text));
 const html=(await text('index.html')).replace('style.css?v=__VERSION__','style.css?v='+version(css)).replace('app.js?v=__VERSION__','app.js?v='+version(app));
 if(html.includes('__VERSION__'))throw Error('Unresolved asset version in index.html');
 const assets={
  '/':{type:'text/html; charset=utf-8',text:html},
  '/app.js':{type:'text/javascript; charset=utf-8',text:app,version:version(app)},
  '/style.css':{type:'text/css; charset=utf-8',text:css,version:version(css)},
  '/manifest.webmanifest':{type:'application/manifest+json; charset=utf-8',text:await text('manifest.webmanifest')},
  '/sw.js':{type:'text/javascript; charset=utf-8',text:await text('sw.js')},
  '/bank.js':{type:'text/javascript; charset=utf-8',text:await text('bank.js')},
  '/qr.js':{type:'text/javascript; charset=utf-8',text:await text('qr.js')},
  '/logo.svg':{...logo,version:version(logo.text)},
  '/feather.svg':{...feather,version:version(feather.text)},
  '/icon-192.png':await picture('icon-192.png'),
  '/icon-512.png':await picture('icon-512.png')
 };
 const files=(await readdir(resolve(root,'src'))).filter(f=>/^\d\d-.*\.js$/.test(f)).sort();
 const source=(await Promise.all(files.map(f=>readFile(resolve(root,'src',f),'utf8')))).join('');
 const bundle='const ASSETS='+JSON.stringify(assets)+';\n'+source;
 await mkdir(dirname(out),{recursive:true});await writeFile(out,bundle);
 return {out,files:files.length,bytes:Buffer.byteLength(bundle),sha256:createHash('sha256').update(bundle).digest('hex')};
}
if(process.argv[1]===fileURLToPath(import.meta.url))console.log(await build(process.argv[2]&&resolve(process.argv[2])));
