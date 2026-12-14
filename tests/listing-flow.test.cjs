const {test,afterEach}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const Module=require('node:module');
const modules=process.env.LOCAL_NODE_MODULES||path.resolve('node_modules');
const {JSDOM}=require(path.join(modules,'jsdom'));
const ts=require(path.join(modules,'typescript'));
const dom=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',{url:'https://example.test'});
global.window=dom.window;global.document=dom.window.document;global.localStorage=window.localStorage;global.sessionStorage=window.sessionStorage;
Object.defineProperty(global,'navigator',{value:window.navigator,configurable:true});
global.IS_REACT_ACT_ENVIRONMENT=true;
window.HTMLElement.prototype.scrollTo=function(){};
let modalOpens=0;
window.HTMLDialogElement.prototype.showModal=function(){this.open=true;modalOpens++};
window.HTMLDialogElement.prototype.close=function(){this.open=false};
const React=require(path.join(modules,'react'));
const {createRoot}=require(path.join(modules,'react-dom/client'));
const {act}=React;
let requestCalls=[],requestImpl,listener,sessionToken=null,publishedListing=null;
const originalFetch=global.fetch;
const stubBorder=()=>{global.fetch=async()=>({ok:true,json:async()=>({features:[{geometry:{type:'Polygon',coordinates:[[[60,40],[61,40],[61,41],[60,40]]]}}]})});};
const renderedEntities=[],maps=[];
const defaultRoad=async(_key,points)=>({route:[points[0],[points[0][0]+.01,points[0][1]-.01],...points.slice(1)],route_kind:'road',distance_km:300,route_id:'road-1',route_token:'signed-road'});
let roadImpl=defaultRoad;
class ApiError extends Error{constructor(status,message,code,reason){super(message);Object.assign(this,{status,code,reason})}}
const client={ApiError,telegram:()=>undefined,saveAuth:()=>{},getToken:()=>sessionToken,clearAuth:async()=>{},cacheListings:async()=>{},cachedListings:async()=>null,flushQueue:async()=>{},queueAction:async()=>{},api:async(action,method,body,params,signal)=>{
 requestCalls.push({action,body,signal,params});
 if(action==='routes'){const result=await roadImpl('',body.points);return {routes:Array.isArray(result)?result:[result]};}
 return requestImpl(action,body,signal,params);
}};
class Entity{constructor(options,element){this.options=options;this.element=element;renderedEntities.push(this);if(options?.layer==='any'&&options.onClick)listener=options.onClick}}
class MapInstance{
 zoom=9;
 constructor(_root,_options,children=[]){this.children=new Set(children);this.updates=[];maps.push(this)}
 addChild(entity){this.children.add(entity);return this}
 removeChild(entity){assert.equal(this.children.delete(entity),true,'remove only an attached map entity');return this}
 update(options){this.updates.push(options)}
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
  if(name==='./Forms'&&parent.filename.endsWith('App.tsx'))return {...originalLoad.call(this,name,parent,...rest),ListingForm:props=>React.createElement('button',{onClick:()=>props.onCreated(publishedListing)},'Sinov e’lonini joylash')};
 }
 return originalLoad.call(this,name,parent,...rest);
};
for(const extension of ['.ts','.tsx'])require.extensions[extension]=(module,filename)=>{
 const source=fs.readFileSync(filename,'utf8').replaceAll('import.meta.env','({VITE_YANDEX_MAPS_API_KEY:"map-key"})');
 module._compile(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,filename);
};
const {ListingForm,Modal}=require('../src/Forms.tsx');
const RouteEditor=require('../src/RouteEditor.tsx').default;
const {default:LogisticsMap,groupMarkers,clusterExpansionZoom}=require('../src/Map.tsx');
const App=require('../src/App.tsx').default;
const {cities}=require('../src/domain.ts');
const {routeKey}=require('../src/listingDraft.ts');
const user={id:'00000000-0000-4000-8000-000000000002',role:'driver',name:'Haydovchi',phone:'+998901234567',phone_verified:true,onboarding_complete:true,has_password:true};
let root;
async function render(element){if(!root)root=createRoot(document.getElementById('root'));await act(async()=>{root.render(element)});}
async function settle(){await act(async()=>{await new Promise(resolve=>setTimeout(resolve,950))});}
const button=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes(text));
async function click(element){assert.ok(element);await act(async()=>{element.click()});}
async function mapZoom(zoom){await act(async()=>{
 const map=maps.at(-1);map.zoom=zoom;
 for(const entity of map.children)entity.options?.onUpdate?.({location:{zoom},mapInAction:false});
});}
async function input(element,value){assert.ok(element);await act(async()=>{
 const proto=element.tagName==='SELECT'?window.HTMLSelectElement.prototype:window.HTMLInputElement.prototype;
 Object.getOwnPropertyDescriptor(proto,'value').set.call(element,value);
 element.dispatchEvent(new window.Event(element.tagName==='SELECT'?'change':'input',{bubbles:true}));
});}
async function submit(){await act(async()=>{document.querySelector('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}))});}
afterEach(async()=>{if(root){await act(async()=>root.unmount());root=null}localStorage.clear();sessionStorage.clear();requestCalls=[];roadImpl=defaultRoad;renderedEntities.length=0;maps.length=0;listener=undefined;sessionToken=null;publishedListing=null;global.fetch=originalFetch;});

test('all listing steps work, later payment fields do not block details, and double submit sends once',async()=>{
 let finish,created=0,createdItem;
 requestImpl=async action=>action==='assets'?{items:[]}:new Promise(resolve=>{finish=resolve});
 localStorage.setItem('elogistika-draft-'+user.id,JSON.stringify({draft:{title:'MAN sinov',weight:'20',volume:'86',length:'13.6',payment_term:'',price:'12345'},stops:[{label:'Toshkent',point:cities.Toshkent,note:'',confirmed:true},{label:'Samarqand',point:cities.Samarqand,note:'',confirmed:true}]}));
 await render(React.createElement(ListingForm,{user,demo:false,onCreated:item=>{created++;createdItem=item;}}));await settle();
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
 const savedItem={id:'published-id',kind:'truck'};
 await act(async()=>finish({item:savedItem}));assert.equal(created,1);assert.equal(createdItem,savedItem);assert.equal(localStorage.getItem('elogistika-draft-'+user.id),null);
});

test('changing a stop builds a road, preserves its bends and anchors markers',async()=>{
 requestImpl=async()=>{throw new Error('unexpected non-routing request')};
 const ready=[];
 function Editor(){const [stops,setStops]=React.useState([{label:'Toshkent',point:cities.Toshkent,note:''},{label:'Samarqand',point:cities.Samarqand,note:''}]);return React.createElement(RouteEditor,{stops,onChange:setStops,guides:[],onGuidesChange:()=>{},onReadyChange:value=>ready.push(value)})}
 await render(React.createElement(Editor));await settle();await click(button('Barcha nuqtalarni xaritada belgilash'));
 assert.ok(document.body.textContent.includes('avtomobil yo‘li'));assert.equal(requestCalls.filter(c=>c.action==='routes').length,1);assert.equal(activeRoads().length,1);
 await input(document.querySelector('select'),'Buxoro');assert.equal(activeRoads().length,0,'old road is removed before the next response');await settle();
 assert.equal(requestCalls.filter(c=>c.action==='routes').length,2);assert.equal(ready.at(-1),routeKey([cities.Buxoro,cities.Samarqand]));
 assert.equal(activeRoads().length,1);const [line]=activeRoads();
 assert.equal(line.options.geometry.coordinates.length,3);assert.deepEqual(line.options.style.stroke,[{color:'#0967d8',width:7,opacity:1}]);
 const marker=renderedEntities.find(e=>e.options?.coordinates&&e.element);
 assert.equal(marker.element.className,'map-marker-anchor');assert.equal(marker.element.firstChild.style.transform,'translate(-50%, -50%)');
});
test('a pending route allows publishing with the server approximate fallback',async()=>{
 requestImpl=async action=>action==='assets'?{items:[]}:{item:{id:'fallback-listing'}};
 roadImpl=async()=>new Promise(()=>{});
 localStorage.setItem('elogistika-draft-'+user.id,JSON.stringify({draft:{title:'API siz yo‘nalish',weight:'20',volume:'86',length:'13.6'},stops:[{label:'Toshkent',point:cities.Toshkent,note:'',confirmed:true},{label:'Samarqand',point:cities.Samarqand,note:'',confirmed:true}]}));
 await render(React.createElement(ListingForm,{user,demo:false,onCreated:()=>{}}));
 await submit();assert.ok(document.querySelector('.form-grid.three'));
 await submit();await settle();assert.ok(document.querySelector('.route-summary'));
 await submit();assert.equal(requestCalls.filter(call=>call.action==='listings').length,1);
 assert.equal(requestCalls.find(call=>call.action==='listings').body.route_geometry,undefined);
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
  };
  function Editor(){
  const [stops,setStops]=React.useState([{label:'Toshkent',point:cities.Toshkent,note:''},{label:'Samarqand',point:cities.Samarqand,note:''}]);
  const [guides,setGuides]=React.useState([]);
  return React.createElement(RouteEditor,{stops,onChange:setStops,guides,onGuidesChange:setGuides});
 }
 await render(React.createElement(Editor));await settle();await click(button('Barcha nuqtalarni xaritada belgilash'));assert.equal(activeRoads().length,1);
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

function mapListing(overrides={}){
 return {id:'00000000-0000-4000-8000-000000000010',owner_id:user.id,kind:'cargo',title:'Qadoqlangan mebel',origin:'Toshkent',destination:'Samarqand',pickup:cities.Toshkent,position:cities.Toshkent,dropoff:cities.Samarqand,route:[cities.Toshkent,cities.Samarqand],route_kind:'road',distance_km:300,weight:12,free_weight:12,volume:40,length:6,body:'tent',vehicle:'fura',price:1500000,payment:'cash',payment_term:'Yetkazilganda',status:'active',departure:new Date().toISOString(),expires_at:new Date(Date.now()+86400000).toISOString(),created_at:new Date().toISOString(),owner_role:'shipper',owner_name:'Sinov',verified:false,...overrides};
}

test('co-located listings remain reachable at maximum zoom and selected listing stays separate',()=>{
 const first=mapListing(),second=mapListing({id:'00000000-0000-4000-8000-000000000011'});
 const group=groupMarkers([first,second],undefined,18);
 assert.equal(group.individual.length,0);assert.deepEqual([...group.clusters.values()][0].ids,[first.id,second.id]);
 const selected=groupMarkers([first,second],first.id,18);
 assert.deepEqual(selected.individual,[first]);assert.deepEqual([...selected.clusters.values()][0].ids,[second.id]);
 assert.equal([...selected.clusters.values()][0].besideSelected,true);
});

test('zoomed-out counts become safe price-free icons and open an updated detail card',async()=>{
 stubBorder();let picked,saved=0,opened=0;
 const item=mapListing({title:'<img src=x onerror=alert(1)>'});
 const props={items:[item],selected:null,onSelect:value=>{picked=value},dark:false,onSave:()=>saved++,onOpenDetails:()=>opened++,onDismiss:()=>{}};
 await render(React.createElement(LogisticsMap,props));
 const count=[...maps.at(-1).children].find(entity=>entity.element?.classList.contains('map-marker-cluster'));
 assert.equal(count.element.textContent,'1');
 await click(count.element);
 assert.equal(maps.at(-1).updates.at(-1).location.zoom,10);assert.equal(picked,undefined);
 await mapZoom(10);
 const marker=()=>[...maps.at(-1).children].find(entity=>entity.element?.classList.contains('map-listing-pin'));
 assert.ok(marker());assert.equal(marker().element.textContent,'');assert.equal(marker().element.querySelector('img'),null);
 assert.ok(marker().element.querySelector('svg'));assert.ok(marker().element.getAttribute('aria-label').includes(item.title));
 assert.equal(maps.at(-1).children.has(count),false,'old count is removed after zooming in');
 assert.equal(marker().element.tagName,'BUTTON');assert.equal(marker().options.hideOutsideViewport,false);
 await click(marker().element);assert.equal(picked.id,item.id);
 const updated={...item,price:2000000};
 await render(React.createElement(LogisticsMap,{...props,items:[updated],selected:updated}));
 assert.equal(marker().element.textContent,'');
 assert.match(document.querySelector('.map-card-price').textContent.replace(/\s/g,''),/2000000/);
 assert.ok(document.querySelector('.map-listing-card'));assert.equal(document.querySelector('.map-listing-card h2').textContent,item.title);
 await click(document.querySelector('.map-listing-card [aria-label="E’lonni saqlash"]'));assert.equal(saved,1);
 await click(document.querySelector('.map-listing-card>.primary'));assert.equal(opened,1);
 assert.ok(maps.at(-1).updates.some(update=>update.location?.bounds));
 await render(React.createElement(LogisticsMap,{...props,items:[updated],selected:null}));
 await mapZoom(6);assert.equal(marker(),undefined,'zooming out removes the individual icon');
 assert.equal([...maps.at(-1).children].filter(entity=>entity.element?.classList.contains('map-marker-cluster')).length,1);
});

test('screen-space grouping conserves counts, ignores result ordering and splits with zoom',()=>{
 const first=mapListing({id:'a',pickup:[69,41]}),second=mapListing({id:'b',pickup:[69.03,41]}),far=mapListing({id:'c',pickup:[60,41]});
 const items=[first,second,far];
 const distant=groupMarkers(items,undefined,6);
 assert.equal(distant.individual.length,0);assert.deepEqual([...distant.clusters.values()].map(group=>group.count),[2,1]);
 assert.deepEqual(groupMarkers([...items].reverse(),undefined,6),distant);
 const expanded=clusterExpansionZoom([first,second],6);
 assert.ok(expanded>=10&&expanded<=18);
 const near=groupMarkers(items,undefined,expanded);
 assert.equal(near.individual.length,3);assert.equal(near.clusters.size,0);
 for(const zoom of [6,10,14,18]){
  const group=groupMarkers(items,'a',zoom),ids=[...group.individual.map(item=>item.id),...[...group.clusters.values()].flatMap(cluster=>cluster.ids)];
  assert.deepEqual(ids.sort(),['a','b','c']);assert.equal(new Set(ids).size,3);
 }
});

test('nearby points across a grid boundary remain in one cluster',()=>{
 const zoom=6,scale=256*2**zoom,boundary=157*72;
 const longitude=x=>x/scale*360-180;
 const items=[mapListing({id:'a',pickup:[longitude(boundary-1),41]}),mapListing({id:'b',pickup:[longitude(boundary+1),41]})];
 const group=groupMarkers(items,undefined,zoom);
 assert.equal(group.clusters.size,1);assert.equal([...group.clusters.values()][0].count,2);
});

test('co-located counts expand then offer every listing at maximum zoom without new requests',async()=>{
 stubBorder();let picked;
 const items=[mapListing({id:'a'}),mapListing({id:'b'})];
 await render(React.createElement(LogisticsMap,{items,selected:null,onSelect:item=>{picked=item},dark:false}));
 const cluster=()=>[...maps.at(-1).children].find(entity=>entity.element?.classList.contains('map-marker-cluster'));
 assert.equal(cluster().element.textContent,'2');
 await click(cluster().element);assert.equal(document.querySelector('.map-cluster-card'),null);
 assert.equal(maps.at(-1).updates.at(-1).location.zoom,18);
 await mapZoom(18);await click(cluster().element);
 assert.equal(document.querySelectorAll('.map-cluster-list>button').length,2);
 await click(document.querySelectorAll('.map-cluster-list>button')[1]);assert.equal(picked.id,'b');
 assert.equal(requestCalls.length,0,'clustering needs no backend calls');
 await render(React.createElement(LogisticsMap,{items:[],selected:null,onSelect:()=>{},dark:false}));
 assert.equal(cluster(),undefined);assert.equal(document.querySelector('.map-cluster-card'),null);
});

test('publishing cargo switches away from the truck filter and displays it before the fresh feed returns',async()=>{
 stubBorder();sessionToken='test-session';publishedListing=mapListing();let oldFeed,newFeed;
 requestImpl=async(action,_body,_signal,params)=>{
  if(action==='config')return {demo:false,telegram:false};
  if(action==='me')return {user:{...user,role:'shipper'}};
  if(action==='mine')return {items:[]};
  if(action==='listings'){
   if(params.kind==='truck'&&params.from==='Toshkent')return new Promise(resolve=>{oldFeed=resolve});
   if(params.kind==='cargo'&&params.fresh==='1')return new Promise(resolve=>{newFeed=resolve});
   return {items:[],demo:false};
  }
  throw new Error('Unexpected request: '+action);
 };
 await render(React.createElement(App));await settle();
 assert.match(document.querySelector('.kind-tabs .active').textContent,/Yuklar/);
 await click(button('Mashinalar'));await settle();
 assert.match(document.querySelector('.kind-tabs .active').textContent,/Mashinalar/);
 await input(document.getElementById('from'),'Toshkent');await settle();assert.ok(oldFeed);
 await click(button('E’lon berish'));await click(button('Sinov e’lonini joylash'));await settle();
 assert.match(document.querySelector('.kind-tabs .active').textContent,/Yuklar/);
 assert.equal(document.getElementById('from').value,'');assert.ok(newFeed);
 assert.equal(document.querySelector('.map-listing-card h2').textContent,publishedListing.title);
 const latest=requestCalls.filter(call=>call.action==='listings').at(-1);assert.equal(latest.params.fresh,'1');assert.equal(latest.params.kind,'cargo');
 await act(async()=>oldFeed({items:[mapListing({kind:'truck',title:'Eski filtr natijasi'})],demo:false}));
 assert.equal(document.querySelector('.map-listing-card h2').textContent,publishedListing.title);
 await act(async()=>newFeed({items:[publishedListing],demo:false}));
 assert.match(document.querySelector('.map-feed-summary').textContent,/1 ta yuk topildi/);
});

test('opening the map shows an existing cargo before selection even for a shipper with an old truck preference',async()=>{
 stubBorder();sessionToken='test-session';sessionStorage.setItem('elogistika-feed-kind','truck');
 const item=mapListing();
 requestImpl=async(action,_body,_signal,params)=>{
  if(action==='config')return {demo:false,telegram:false};
  if(action==='me')return {user:{...user,role:'shipper'}};
  if(action==='mine')return {items:[item]};
  if(action==='listings')return {items:params.kind==='cargo'?[{...item,route:[]}]:[],demo:false};
  if(action==='listing')return {item};
  throw new Error('Unexpected request: '+action);
 };
 await render(React.createElement(App));await settle();
 assert.match(document.querySelector('.kind-tabs .active').textContent,/Yuklar/);
 assert.equal(document.querySelector('.map-listing-card'),null,'full card stays closed until a marker is clicked');
 const cluster=[...maps.at(-1).children].find(entity=>entity.element?.classList.contains('map-marker-cluster'));
 assert.equal(cluster.element.textContent,'1','an existing cargo is counted on initial load');
 await mapZoom(11);
 const marker=[...maps.at(-1).children].find(entity=>entity.element?.classList.contains('map-listing-pin'));
 assert.ok(marker,'zooming in reveals the compact cargo icon');
 assert.equal(marker.element.textContent,'');assert.match(marker.element.getAttribute('aria-label'),/12 t/);
 await click(marker.element);
 assert.equal(document.querySelector('.map-listing-card h2').textContent,item.title);
});
