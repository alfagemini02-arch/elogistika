const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {spawnSync}=require('node:child_process');
const {pathToFileURL}=require('node:url');
const modules=process.env.LOCAL_NODE_MODULES||path.resolve('node_modules');
const ts=require(path.join(modules,'typescript'));
const project=path.resolve(__dirname,'..');

function compiledRuntime(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'elogistika-runtime-'));
 const files=['api/handler.ts','server/routing.ts','src/domain.ts','src/demo.ts','src/telegram.ts'];
 fs.writeFileSync(path.join(root,'package.json'),'{"type":"module"}');
 for(const relative of files){
  const source=fs.readFileSync(path.join(project,relative),'utf8');
  const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
  const target=path.join(root,relative.replace(/\.ts$/,'.js'));
  fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,compiled);
 }
 return {root,close(){
  // Only the directory returned by mkdtemp above is removed; no external paths.
  assert.equal(path.dirname(root),path.resolve(os.tmpdir()));
  assert.ok(path.basename(root).startsWith('elogistika-runtime-'));
  fs.rmSync(root,{recursive:true,force:true});
 }};
}

test('emitted API local imports resolve without TypeScript files or extension guessing',()=>{
 const runtime=compiledRuntime();
 try{
  for(const relative of ['api/handler.js','server/routing.js','src/demo.js','src/domain.js']){
   const filename=path.join(runtime.root,relative);
   const source=ts.createSourceFile(filename,fs.readFileSync(filename,'utf8'),ts.ScriptTarget.ES2022,true,ts.ScriptKind.JS);
   for(const statement of source.statements){
    if(!ts.isImportDeclaration(statement)||!ts.isStringLiteral(statement.moduleSpecifier))continue;
    const specifier=statement.moduleSpecifier.text;if(!specifier.startsWith('.'))continue;
    assert.ok(specifier.endsWith('.js'),`${relative}: runtime import must end in .js: ${specifier}`);
    assert.ok(fs.existsSync(path.resolve(path.dirname(filename),specifier)),`${relative}: missing ${specifier}`);
   }
  }
 }finally{runtime.close();}
});

test('native Node ESM loads demo, routing and Telegram modules after compilation',()=>{
 const runtime=compiledRuntime();
 try{
  // Only resolve installed third-party dependencies; local imports use unmodified Node ESM resolution.
  const loader=path.join(runtime.root,'dependencies.mjs');
  const zod=pathToFileURL(path.join(modules,'zod/index.js')).href;
  const neonStub=path.join(runtime.root,'neon-stub.mjs');
  fs.writeFileSync(neonStub,`export function neon(){throw new Error('database must not be used by public config/demo smoke test');}`);
  const neon=pathToFileURL(neonStub).href;
  fs.writeFileSync(loader,`import {registerHooks} from 'node:module';registerHooks({resolve(s,c,next){return next(s==='zod'?${JSON.stringify(zod)}:s==='@neondatabase/serverless'?${JSON.stringify(neon)}:s,c);}});`);
  const runner=path.join(runtime.root,'smoke.mjs');
  fs.writeFileSync(runner,`import assert from 'node:assert/strict';
import handler from './api/handler.js';
import {demoListings} from './src/demo.js';
import {road} from './server/routing.js';
import {initializeTelegramView} from './src/telegram.js';
assert.ok(demoListings.length>0);
assert.ok(demoListings.every(item=>item.pickup.length===2&&item.route.length>=2));
async function request(action){let body;const headers={};const response={statusCode:200,setHeader(k,v){headers[k]=v},end(value){body=JSON.parse(value)}};await handler({url:'/api?action='+action,method:'GET',headers:{}},response);return {status:response.statusCode,body,headers};}
const config=await request('config');assert.equal(config.status,200);assert.equal(config.body.demo,true);
const listings=await request('listings');assert.equal(listings.status,200);assert.equal(listings.body.demo,true);assert.ok(listings.body.items.length>0);
assert.equal((await road([[65,40],[66,40]],'')).route_kind,'approximate');
const calls=[];
const app={initData:'',ready(){calls.push('ready')},expand(){calls.push('expand')},isVersionAtLeast(v){assert.equal(v,'7.7');return false},disableVerticalSwipes(){calls.push('disable')},enableVerticalSwipes(){calls.push('enable')}};
initializeTelegramView(app)();assert.deepEqual(calls,[]);
app.initData='signed-data';initializeTelegramView(app)();assert.deepEqual(calls,['ready','expand']);
calls.length=0;app.isVersionAtLeast=()=>true;initializeTelegramView(app)();assert.deepEqual(calls,['ready','expand','disable','enable']);
console.log('Native ESM and Telegram compatibility passed');`);
  const result=spawnSync(process.execPath,['--import',pathToFileURL(loader).href,runner],{encoding:'utf8',timeout:15000});
  assert.equal(result.status,0,result.stderr||result.error?.message||result.stdout);
 }finally{runtime.close();}
});
