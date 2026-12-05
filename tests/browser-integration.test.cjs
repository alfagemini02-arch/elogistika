const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const ts=require(path.join(process.env.LOCAL_NODE_MODULES||path.resolve('node_modules'),'typescript'));

function loadModule(filename,globals={}){
 const source=fs.readFileSync(path.join(__dirname,'..','src',filename),'utf8');
 const output=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};vm.runInNewContext(output,{exports,setTimeout,clearTimeout,...globals});return exports;
}
function mapFixture(preloaded=false){
 const scripts=[],window={};let calls=0,mounted=false,ready;
 const api={ready:new Promise(resolve=>{ready=resolve}),getDefaultConfig(){return {setApikeys(keys){
  if(mounted)throw new Error("ymaps3: can't set up apikeys.");
  assert.equal(keys.router,'test-key');calls++;
 }}}};
 if(preloaded)window.ymaps3=api;
 const document={createElement(){return {remove(){this.removed=true}}},head:{appendChild(script){scripts.push(script)}}};
 const {loadYandexMaps}=loadModule('yandex.ts',{window,document});
 return {scripts,window,api,ready,loadYandexMaps,mount(){mounted=true},calls:()=>calls};
}

test('opening and reopening the listing map reuses configuration after the main map mounts',async()=>{
 const f=mapFixture();const first=f.loadYandexMaps('test-key');
 assert.equal(f.scripts.length,1);
 f.window.ymaps3=f.api;f.scripts[0].onload();
 // Another consumer arrives while the SDK exists but ready has not resolved.
 const concurrent=f.loadYandexMaps('test-key');assert.equal(concurrent,first);
 f.ready();assert.equal(await first,f.api);f.mount();
 for(let i=0;i<3;i++)assert.equal(await f.loadYandexMaps('test-key'),f.api);
 assert.equal(f.calls(),0,'Map key must never be reused as a Router key');assert.equal(f.scripts.length,1);
});

test('a preloaded SDK is also initialized only once for concurrent map consumers',async()=>{
 const f=mapFixture(true),first=f.loadYandexMaps('test-key'),second=f.loadYandexMaps('test-key');
 assert.equal(first,second);f.ready();await first;f.mount();
 assert.equal(await f.loadYandexMaps('test-key'),f.api);
 assert.equal(f.calls(),0);assert.equal(f.scripts.length,0);
});

test('a failed script load can be retried without retaining the failed script',async()=>{
 const f=mapFixture(),failed=f.loadYandexMaps('test-key');
 f.scripts[0].onerror();await assert.rejects(failed,/API fayli yuklanmadi/);
 assert.equal(f.scripts[0].removed,true);
 const retry=f.loadYandexMaps('test-key');assert.equal(f.scripts.length,2);
 f.window.ymaps3=f.api;f.scripts[1].onload();f.ready();
 assert.equal(await retry,f.api);assert.equal(f.calls(),0);
});

const {bindTelegramBackButton}=loadModule('telegram.ts');
function telegramFixture(initData,supported){
 const calls=[],handler=()=>{};
 const app={initData,isVersionAtLeast(version){assert.equal(version,'6.1');return supported},BackButton:{
  show(){calls.push('show')},hide(){calls.push('hide')},
  onClick(cb){assert.equal(cb,handler);calls.push('on')},offClick(cb){assert.equal(cb,handler);calls.push('off')}
 }};return {app,calls,handler};
}
test('ordinary browsers and Telegram 6.0 never call unsupported BackButton methods',()=>{
 for(const [initData,supported] of [['',false],['',true],['signed-data',false]]){
  const f=telegramFixture(initData,supported);bindTelegramBackButton(f.app,f.handler)();assert.deepEqual(f.calls,[]);
 }
 bindTelegramBackButton(undefined,()=>{})();
});
test('supported Telegram registers the close handler and removes it on modal cleanup',()=>{
 const f=telegramFixture('signed-data',true),cleanup=bindTelegramBackButton(f.app,f.handler);
 assert.deepEqual(f.calls,['on','show']);cleanup();assert.deepEqual(f.calls,['on','show','off','hide']);
});
test('non-dismissible modals and SDKs without version support do not register BackButton',()=>{
 const f=telegramFixture('signed-data',true);
 bindTelegramBackButton(f.app,f.handler,false)();
 delete f.app.isVersionAtLeast;bindTelegramBackButton(f.app,f.handler)();assert.deepEqual(f.calls,[]);
});
