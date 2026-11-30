const {test,afterEach}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const Module=require('node:module');
const modules=process.env.LOCAL_NODE_MODULES||path.resolve('node_modules');
const {JSDOM}=require(path.join(modules,'jsdom'));
const ts=require(path.join(modules,'typescript'));
const dom=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',{url:'https://example.test'});
global.window=dom.window;global.document=dom.window.document;global.localStorage=window.localStorage;
Object.defineProperty(global,'navigator',{value:window.navigator,configurable:true});
global.IS_REACT_ACT_ENVIRONMENT=true;
window.HTMLElement.prototype.scrollTo=function(){};
let modalOpens=0;
window.HTMLDialogElement.prototype.showModal=function(){this.open=true;modalOpens++};
window.HTMLDialogElement.prototype.close=function(){this.open=false};
const React=require(path.join(modules,'react'));
const {createRoot}=require(path.join(modules,'react-dom/client'));
const {act}=React;
let requestCalls=[],requestImpl,listener;
class ApiError extends Error{constructor(status,message,code,reason){super(message);Object.assign(this,{status,code,reason})}}
const client={ApiError,telegram:()=>undefined,saveAuth:()=>{},api:async(action,method,body,params,signal)=>{
 requestCalls.push({action,body,signal});return requestImpl(action,body,signal);
}};
class Entity{constructor(options){if(options?.onClick)listener=options.onClick}}
class MapInstance{zoom=9;addChild(){return this}removeChild(){return this}update(){}destroy(){}}
const sdk={YMap:MapInstance,YMapDefaultSchemeLayer:Entity,YMapDefaultFeaturesLayer:Entity,YMapListener:Entity,YMapMarker:Entity,YMapFeature:Entity};
const originalResolve=Module._resolveFilename,originalLoad=Module._load;
Module._resolveFilename=function(name,parent,...rest){
 if(['react','react/jsx-runtime','react-dom/client','lucide-react','zod'].includes(name))return originalResolve.call(this,path.join(modules,name),parent,...rest);
 if(name.endsWith('.js')&&name.startsWith('.')&&parent?.filename.endsWith('.ts')){
  const file=path.resolve(path.dirname(parent.filename),name.slice(0,-3)+'.ts');if(fs.existsSync(file))return file;
 }
 return originalResolve.call(this,name,parent,...rest);
};
Module._load=function(name,parent,...rest){
 if(parent?.filename.includes(path.sep+'src'+path.sep)){
  if(name==='./client')return client;
  if(name==='./yandex')return {loadYandexMaps:async()=>sdk};
 }
 return originalLoad.call(this,name,parent,...rest);
};
for(const extension of ['.ts','.tsx'])require.extensions[extension]=(module,filename)=>{
 const source=fs.readFileSync(filename,'utf8').replaceAll('import.meta.env','({VITE_YANDEX_MAPS_API_KEY:"map-key"})');
 module._compile(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,filename);
};
const {ListingForm,Modal}=require('../src/Forms.tsx');
const RouteEditor=require('../src/RouteEditor.tsx').default;
const {cities}=require('../src/domain.ts');
const {routeKey}=require('../src/listingDraft.ts');
const user={id:'00000000-0000-4000-8000-000000000002',role:'driver',name:'Haydovchi',phone:'+998901234567',phone_verified:true,onboarding_complete:true};
let root;
async function render(element){if(!root)root=createRoot(document.getElementById('root'));await act(async()=>{root.render(element)});}
async function settle(){await act(async()=>{await new Promise(resolve=>setTimeout(resolve,950))});}
const route=points=>({route:points,route_kind:'road',distance_km:310});
const button=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes(text));
async function click(element){assert.ok(element);await act(async()=>{element.click()});}
async function input(element,value){assert.ok(element);await act(async()=>{
 const proto=element.tagName==='SELECT'?window.HTMLSelectElement.prototype:window.HTMLInputElement.prototype;
 Object.getOwnPropertyDescriptor(proto,'value').set.call(element,value);
 element.dispatchEvent(new window.Event(element.tagName==='SELECT'?'change':'input',{bubbles:true}));
});}
async function submit(){await act(async()=>{document.querySelector('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}))});}
afterEach(async()=>{if(root){await act(async()=>root.unmount());root=null}localStorage.clear();requestCalls=[];});

test('all listing steps work, later payment fields do not block details, and double submit sends once',async()=>{
 let finish,created=0;
 requestImpl=async(action,body)=>action==='route-preview'?route(body.points):new Promise(resolve=>{finish=resolve});
 localStorage.setItem('elogistika-draft-'+user.id,JSON.stringify({draft:{title:'MAN sinov',payment_term:'',price:'12345'}}));
 await render(React.createElement(ListingForm,{user,demo:false,onCreated:()=>created++}));await settle();
 assert.equal(requestCalls.filter(c=>c.action==='route-preview').length,1);
 await submit();assert.ok(document.querySelector('.form-grid.three'));
 assert.equal(document.querySelector('input[type=number]').value,'20','driver starts with truck capacity');
 await submit();assert.ok(document.querySelector('.route-summary'),'step 3 reached despite empty payment term');
 const fields=[...document.querySelectorAll('.field')];
 await input(fields.find(f=>f.textContent.includes('muddati')).querySelector('input'),'Yetkazilganda');
 await submit();assert.equal(document.querySelector('fieldset').disabled,true);
 await submit();assert.equal(requestCalls.filter(c=>c.action==='listings').length,1);
 assert.equal(requestCalls.find(c=>c.action==='listings').body.price,12345);
 await act(async()=>finish({item:{}}));assert.equal(created,1);assert.equal(localStorage.getItem('elogistika-draft-'+user.id),null);
});

test('authorization error remains visible and moving points does not spam the provider',async()=>{
 requestImpl=async()=>{throw new ApiError(503,'Router ruxsati yo‘q','ROUTING_UNAVAILABLE','AUTH')};
 function Editor(){const [stops,setStops]=React.useState([{label:'Toshkent',point:cities.Toshkent,note:''},{label:'Samarqand',point:cities.Samarqand,note:''}]);return React.createElement(RouteEditor,{stops,onChange:setStops,guides:[],onGuidesChange:()=>{}})}
 await render(React.createElement(Editor));await settle();
 assert.ok(document.body.textContent.includes('Router ruxsati yo‘q'));
 await input(document.querySelector('select'),'Buxoro');await settle();assert.equal(requestCalls.length,1);
 assert.ok(document.body.textContent.includes('Router ruxsati yo‘q'));
 await click(button('Qayta hisoblash'));assert.equal(requestCalls.length,2);
});

test('an old route response cannot make a newly selected route ready',async()=>{
 const pending=[],ready=[];
 requestImpl=(action,body)=>new Promise(resolve=>pending.push({resolve,body}));
 function Editor(){const [stops,setStops]=React.useState([{label:'Toshkent',point:cities.Toshkent,note:''},{label:'Samarqand',point:cities.Samarqand,note:''}]);return React.createElement(RouteEditor,{stops,onChange:setStops,guides:[],onGuidesChange:()=>{},onReadyChange:value=>ready.push(value)})}
 await render(React.createElement(Editor));await settle();
 await input(document.querySelector('select'),'Buxoro');await settle();assert.equal(pending.length,2);
 await act(async()=>pending[0].resolve(route(pending[0].body.points)));assert.equal(ready.filter(Boolean).length,0);
 await act(async()=>pending[1].resolve(route(pending[1].body.points)));assert.equal(ready.at(-1),routeKey(pending[1].body.points));
});

test('changing the modal close callback does not close and reopen its map container',async()=>{
 const before=modalOpens;
 await render(React.createElement(Modal,{title:'Sinov',onClose:()=>{}},'Form'));
 await render(React.createElement(Modal,{title:'Sinov',onClose:()=>{}},'Form yangilandi'));
 assert.equal(modalOpens-before,1);assert.equal(document.querySelector('dialog').open,true);
});
