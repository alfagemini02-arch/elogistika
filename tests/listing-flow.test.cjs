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
const renderedEntities=[],maps=[];
const defaultRoad=async(_key,points)=>({route:[points[0],[points[0][0]+.01,points[0][1]-.01],...points.slice(1)],route_kind:'road',distance_km:300,route_id:'road-1',route_token:'signed-road'});
let roadImpl=defaultRoad;
class ApiError extends Error{constructor(status,message,code,reason){super(message);Object.assign(this,{status,code,reason})}}
const client={ApiError,telegram:()=>undefined,saveAuth:()=>{},api:async(action,method,body,params,signal)=>{
 requestCalls.push({action,body,signal});
 if(action==='routes'){const result=await roadImpl('',body.points);return {routes:Array.isArray(result)?result:[result]};}
 return requestImpl(action,body,signal);
}};
class Entity{constructor(options,element){this.options=options;this.element=element;renderedEntities.push(this);if(options?.layer==='any'&&options.onClick)listener=options.onClick}}
class MapInstance{
 zoom=9;
 constructor(_root,_options,children=[]){this.children=new Set(children);maps.push(this)}
 addChild(entity){this.children.add(entity);return this}
 removeChild(entity){assert.equal(this.children.delete(entity),true,'remove only an attached map entity');return this}
 update(){}
 destroy(){this.children.clear()}
}
const activeRoads=()=>maps.flatMap(map=>[...map.children]).filter(entity=>entity.options?.id==='route-editor-road');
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
  if(name==='./yandex')return {...originalLoad.call(this,name,parent,...rest),loadYandexMaps:async()=>sdk};
  if(name==='./yandexRoute')return {buildRoadRoute:(key,points)=>roadImpl(key,points)};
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
const button=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes(text));
async function click(element){assert.ok(element);await act(async()=>{element.click()});}
async function input(element,value){assert.ok(element);await act(async()=>{
 const proto=element.tagName==='SELECT'?window.HTMLSelectElement.prototype:window.HTMLInputElement.prototype;
 Object.getOwnPropertyDescriptor(proto,'value').set.call(element,value);
 element.dispatchEvent(new window.Event(element.tagName==='SELECT'?'change':'input',{bubbles:true}));
});}
async function submit(){await act(async()=>{document.querySelector('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}))});}
afterEach(async()=>{if(root){await act(async()=>root.unmount());root=null}localStorage.clear();requestCalls=[];roadImpl=defaultRoad;renderedEntities.length=0;maps.length=0;listener=undefined;});

test('all listing steps work, later payment fields do not block details, and double submit sends once',async()=>{
 let finish,created=0;
 requestImpl=async()=>new Promise(resolve=>{finish=resolve});
 localStorage.setItem('elogistika-draft-'+user.id,JSON.stringify({draft:{title:'MAN sinov',payment_term:'',price:'12345'}}));
 await render(React.createElement(ListingForm,{user,demo:false,onCreated:()=>created++}));await settle();
 assert.equal(requestCalls.filter(call=>call.action==='routes').length,1,'road is requested through the authenticated OSRM proxy');
 await submit();assert.ok(document.querySelector('.form-grid.three'));
 assert.equal(document.querySelector('input[type=number]').value,'20','driver starts with truck capacity');
 await submit();assert.ok(document.querySelector('.route-summary'),'step 3 reached despite empty payment term');
 const fields=[...document.querySelectorAll('.field')];
 await input(fields.find(f=>f.textContent.includes('muddati')).querySelector('input'),'Yetkazilganda');
 await submit();assert.equal(document.querySelector('fieldset').disabled,true);
 await submit();assert.equal(requestCalls.filter(c=>c.action==='listings').length,1);
 assert.equal(requestCalls.find(c=>c.action==='listings').body.price,12345);
 assert.equal(requestCalls.find(c=>c.action==='listings').body.route_geometry.length,3,'preserve the OSRM road shape through every form step');
 assert.equal(requestCalls.find(c=>c.action==='listings').body.route_token,'signed-road');
 await act(async()=>finish({item:{}}));assert.equal(created,1);assert.equal(localStorage.getItem('elogistika-draft-'+user.id),null);
});

test('changing a stop builds a road, preserves its bends and anchors markers',async()=>{
 requestImpl=async()=>{throw new Error('unexpected non-routing request')};
 const ready=[];
 function Editor(){const [stops,setStops]=React.useState([{label:'Toshkent',point:cities.Toshkent,note:''},{label:'Samarqand',point:cities.Samarqand,note:''}]);return React.createElement(RouteEditor,{stops,onChange:setStops,guides:[],onGuidesChange:()=>{},onReadyChange:value=>ready.push(value)})}
 await render(React.createElement(Editor));await settle();
 assert.ok(document.body.textContent.includes('avtomobil yo‘li'));assert.equal(requestCalls.length,1);assert.equal(activeRoads().length,1);
 await input(document.querySelector('select'),'Buxoro');assert.equal(activeRoads().length,0,'old road is removed before the next response');await settle();
 assert.equal(requestCalls.length,2);assert.equal(ready.at(-1),routeKey([cities.Buxoro,cities.Samarqand]));
 assert.equal(activeRoads().length,1);const [line]=activeRoads();
 assert.equal(line.options.geometry.coordinates.length,3);assert.deepEqual(line.options.style.stroke,[{color:'#0967d8',width:7,opacity:1}]);
 const marker=renderedEntities.find(e=>e.options?.coordinates&&e.element);
 assert.equal(marker.element.className,'map-marker-anchor');assert.equal(marker.element.firstChild.style.transform,'translate(-50%, -50%)');
});
test('a pending route allows form progress while the final publish still requires geometry',async()=>{
 requestImpl=async()=>{throw new Error('must not publish before geometry is ready')};
 roadImpl=async()=>new Promise(()=>{});
 localStorage.setItem('elogistika-draft-'+user.id,JSON.stringify({draft:{title:'API siz yo‘nalish'}}));
 await render(React.createElement(ListingForm,{user,demo:false,onCreated:()=>{}}));
 await submit();assert.ok(document.querySelector('.form-grid.three'));
 await submit();await settle();assert.ok(document.querySelector('.route-summary'));
 await submit();assert.equal(requestCalls.filter(call=>call.action==='listings').length,0);
});
test('changing the modal close callback does not close and reopen its map container',async()=>{
 const before=modalOpens;
 await render(React.createElement(Modal,{title:'Sinov',onClose:()=>{}},'Form'));
 await render(React.createElement(Modal,{title:'Sinov',onClose:()=>{}},'Form yangilandi'));
 assert.equal(modalOpens-before,1);assert.equal(document.querySelector('dialog').open,true);
});

test('a late result for old coordinates cannot replace a newer road',async()=>{
 const pending=[],ready=[];
 roadImpl=(_key,points)=>new Promise(resolve=>pending.push({points,resolve}));
 function Editor(){const [stops,setStops]=React.useState([{label:'Toshkent',point:cities.Toshkent,note:''},{label:'Samarqand',point:cities.Samarqand,note:''}]);return React.createElement(RouteEditor,{stops,onChange:setStops,guides:[],onGuidesChange:()=>{},onReadyChange:(key,route)=>ready.push({key,route})})}
 await render(React.createElement(Editor));await settle();
 await input(document.querySelector('select'),'Buxoro');await settle();assert.equal(pending.length,2);
 await act(async()=>pending[1].resolve(await defaultRoad('',pending[1].points)));
 await act(async()=>pending[0].resolve(await defaultRoad('',pending[0].points)));
 assert.equal(ready.at(-1).key,routeKey([cities.Buxoro,cities.Samarqand]));
 assert.deepEqual(ready.at(-1).route.route[0],cities.Buxoro);
});

test('route errors remain visible and retry recovers without a fake line',async()=>{
 roadImpl=async()=>{throw new Error('Yo‘l topilmadi')};
 const ready=[];
 await render(React.createElement(RouteEditor,{stops:[{label:'Toshkent',point:cities.Toshkent,note:''},{label:'Samarqand',point:cities.Samarqand,note:''}],onChange:()=>{},guides:[],onGuidesChange:()=>{},onReadyChange:key=>ready.push(key)}));await settle();
 assert.ok(document.body.textContent.includes('Yo‘l topilmadi'));assert.equal(ready.at(-1),null);
 assert.equal(renderedEntities.some(e=>e.options?.id==='route-editor-road'),false);
 roadImpl=defaultRoad;await click(button('Qayta hisoblash'));await settle();
 assert.ok(ready.at(-1));assert.equal(document.querySelector('.form-error'),null);
});

test('alternatives, guide clicks and dragging always leave a single current road',async()=>{
 roadImpl=async(key,points)=>{
  const first=await defaultRoad(key,points);
  return [first,{...first,route_id:'road-2',route:[points[0],[points[0][0]+.02,points[0][1]-.02],...points.slice(1)]}];
 function Editor(){
  const [stops,setStops]=React.useState([{label:'Toshkent',point:cities.Toshkent,note:''},{label:'Samarqand',point:cities.Samarqand,note:''}]);
  const [guides,setGuides]=React.useState([]);
  return React.createElement(RouteEditor,{stops,onChange:setStops,guides,onGuidesChange:setGuides});
 }
 await render(React.createElement(Editor));await settle();assert.equal(activeRoads().length,1);
 const first=activeRoads()[0];await click(button('2-yo‘l'));
 assert.equal(activeRoads().length,1);assert.notEqual(activeRoads()[0],first);
 await click(button('Yo‘lni o‘zgartirish'));
 const via=[68.5,40.5];
 await act(async()=>listener({type:'feature'},{coordinates:via}));
 assert.equal(activeRoads().length,0);await settle();
 assert.deepEqual(requestCalls.at(-1).body.points,[cities.Toshkent,via,cities.Samarqand]);
 assert.equal(activeRoads().length,1);
 assert.deepEqual(activeRoads()[0].options.geometry.coordinates.at(-2),via);
 const marker=[...maps.at(-1).children].find(entity=>entity.element?.firstChild?.textContent==='A');
 const moved=[69.2,41.2];
 await act(async()=>marker.options.onDragEnd(moved));assert.equal(activeRoads().length,0);await settle();
 assert.deepEqual(requestCalls.at(-1).body.points,[moved,via,cities.Samarqand]);assert.equal(activeRoads().length,1);
 roadImpl=async()=>{throw new Error('Yo‘l topilmadi')};
 await click(button('Qayta hisoblash'));assert.equal(activeRoads().length,0);await settle();
 assert.equal(activeRoads().length,0,'failure never restores an obsolete road');
});

test('old reverse-click guides can be reordered and each change sends one ordered road request',async()=>{
 const a=[65,40],b=[69,40],far=[68,40],middle=[67,40],near=[66,40];
 function Editor(){
  const [guides,setGuides]=React.useState([{point:far,segment:0},{point:middle,segment:0},{point:near,segment:0}]);
  return React.createElement(RouteEditor,{stops:[{label:'Boshlanish',point:a,note:''},{label:'Manzil',point:b,note:''}],onChange:()=>{},guides,onGuidesChange:setGuides});
 }
 await render(React.createElement(Editor));await settle();
 assert.deepEqual(requestCalls.at(-1).body.points,[a,far,middle,near,b]);
 await click(button('Yo‘lni o‘zgartirish'));await click(button('Nuqtalarni tartiblash'));
 assert.equal(activeRoads().length,0);await settle();
 assert.deepEqual(requestCalls.at(-1).body.points,[a,near,middle,far,b]);assert.equal(activeRoads().length,1);
 await click(document.querySelector('[aria-label="2-nuqtani oldinga olish"]'));await settle();
 assert.deepEqual(requestCalls.at(-1).body.points,[a,middle,near,far,b]);assert.equal(activeRoads().length,1);
});
