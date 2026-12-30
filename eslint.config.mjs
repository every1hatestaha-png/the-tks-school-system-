// The Worker modules share one scope, so worker/check.mjs joins them before linting. "npm run lint" runs both.
import js from '@eslint/js';
import globals from 'globals';
import ts from 'typescript-eslint';
// Modules receive the database without a type, so a forgotten await on it needs its own rule.
const names=new Set(['one','all','run','batch','first','exec']);
const isDb=n=>n.callee.type==='MemberExpression'?names.has(n.callee.property.name)&&(n.callee.object.name==='db'||n.callee.object.property?.name==='db'):['one','all','run'].includes(n.callee.name);
const awaitDb={meta:{type:'problem',schema:[],messages:{missing:'This database call needs await.'}},create:context=>({CallExpression(n){
 if(!isDb(n))return;
 const passed=n=>{let c=n,p=n.parent;while(p.type==='ConditionalExpression'&&p.test!==c||p.type==='LogicalExpression'&&p.right===c||p.type==='SequenceExpression'&&p.expressions.at(-1)===c){c=p;p=p.parent}
  // Started early on purpose: fine when every later use of the variable is awaited.
  if(p.type==='VariableDeclarator'&&p.id.type==='Identifier'){const uses=context.sourceCode.getDeclaredVariables(p)[0].references.filter(r=>r.isRead());return uses.length>0&&uses.every(r=>passed(r.identifier))}
  return p.type==='AwaitExpression'||p.type==='ReturnStatement'||p.type==='ArrowFunctionExpression'&&p.body===c||p.type==='ArrayExpression'||p.type==='CallExpression'&&p.arguments.includes(c)&&p.callee.object?.name==='Promise'||p.type==='MemberExpression'&&['then','catch','finally'].includes(p.property.name)};
 if(!passed(n))context.report({node:n,messageId:'missing'});
}})};
const common={...js.configs.recommended.rules,'no-unused-vars':['error',{ignoreRestSiblings:true}],'no-empty':['error',{allowEmptyCatch:true}],'no-control-regex':'off',eqeqeq:['error','always',{null:'ignore'}],'no-redeclare':['error',{builtinGlobals:false}],'no-self-compare':'error','no-constant-binary-expression':'error','array-callback-return':'error','no-eval':'error','no-implied-eval':'error','no-new-func':'error'};
export default [
 {ignores:['node_modules/','dist/*','!dist/check/','worker/src/','worker/public/qr.js','backups/','.wrangler/']},
 {files:['**/*.mjs'],languageOptions:{globals:globals.node},rules:common},
 {files:['public/app.js','worker/public/*.js'],languageOptions:{sourceType:'script',globals:globals.browser},rules:common},
 {files:['worker/public/sw.js'],languageOptions:{sourceType:'script',globals:globals.serviceworker}},
 // The preview is also joined from shared files, so names from other files look undefined here.
 {files:['preview/worker.mjs'],rules:{'no-undef':'off','no-unused-vars':'off'}},
 // On GitHub the parser would otherwise keep the first version of the file in memory and miss later changes in the same run.
 {files:['dist/check/worker.mjs'],plugins:{ts:ts.plugin,tks:{rules:{'await-db':awaitDb}}},
  languageOptions:{parser:ts.parser,parserOptions:{project:'./worker/tsconfig.json',tsconfigRootDir:import.meta.dirname,disallowAutomaticSingleRunInference:true},globals:{...globals.worker,ASSETS:'readonly',process:'off',Buffer:'off'}},
  rules:{...common,'tks/await-db':'error','ts/no-floating-promises':'error','ts/no-misused-promises':'error','ts/await-thenable':'error'}}
];
