const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
// The fallback runner uses actual locally installed TypeScript and Zod.
// No fake database, network or browser implementation is used by these tests.
const modules=process.env.LOCAL_NODE_MODULES||path.resolve('node_modules');
const ts=require(path.join(modules,'typescript'));
const Module=require('node:module');
const original=Module._resolveFilename;
Module._resolveFilename=function(name,parent,...rest){
 if(name==='zod')return original.call(this,path.join(modules,'zod'),parent,...rest);
 if(name.startsWith('.')&&name.endsWith('.js')&&parent?.filename.endsWith('.ts')){const source=path.resolve(path.dirname(parent.filename),name.slice(0,-3)+'.ts');if(fs.existsSync(source))return source;}
 return original.call(this,name,parent,...rest);
};
require.extensions['.ts']=(module,filename)=>{
 const source=fs.readFileSync(filename,'utf8');
 const output=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
 module._compile(output.outputText,filename);
};
const {listingSchema,listingStops,listingRoutePoints,listingLots,lotPeak,matchCargo}=require('../src/domain.ts');
const {road,requiredRoad,parseRoadResponse}=require('../server/routing.ts');
const {departureISO,draftLotSchema,remapCargoLots,restoreDraftFields,routeKey}=require('../src/listingDraft.ts');
const stops=[{label:'A ombor',point:[65,40],note:''},{label:'B ombor',point:[66,40],note:''},{label:'C ombor',point:[67,40],note:''}];
const lot=(pickup_stop,dropoff_stop,weight=8,volume=10,length=3)=>({title:'Mahsulot',pickup_stop,dropoff_stop,weight,volume,length});
const input={id:'00000000-0000-4000-8000-000000000001',kind:'cargo',title:'Sinov yuki',origin:stops[0].label,destination:stops[2].label,pickup:stops[0].point,dropoff:stops[2].point,stops,
 weight:8,volume:10,length:3,body:'tent',vehicle:'fura',payment:'cash',price:100000,payment_term:'Yetkazilganda',departure:new Date(Date.now()+3600000).toISOString(),dogruz:true,urgent:false,description:'',plate:'',loading:'rear',temp_min:null,temp_max:null};

test('sequential lots reuse capacity at the unload/load boundary',()=>{
 assert.deepEqual(lotPeak([lot(0,1),lot(1,2)],3),{weight:8,volume:10,length:3});
 assert.equal(listingSchema.safeParse({...input,cargo_lots:[lot(0,1),lot(1,2)]}).success,true);
});
test('overlapping lots add all three dimensions independently',()=>{
 assert.deepEqual(lotPeak([lot(0,2,8,4,2),lot(1,2,3,10,5)],3),{weight:11,volume:14,length:7});
 assert.equal(listingSchema.safeParse({...input,cargo_lots:[lot(0,2),lot(1,2)]}).success,false);
});
test('reject reversed, missing and out of range lot stops',()=>{
 for(const bad of [lot(1,1),lot(2,1),lot(0,3),lot(-1,2)])assert.equal(listingSchema.safeParse({...input,cargo_lots:[bad]}).success,false);
});
test('reject mismatched endpoints and duplicate adjacent stops',()=>{
 assert.equal(listingSchema.safeParse({...input,pickup:[64,40]}).success,false);
 assert.equal(listingSchema.safeParse({...input,origin:'Boshqa nom'}).success,false);
 assert.equal(listingSchema.safeParse({...input,stops:[stops[0],stops[0],stops[2]]}).success,false);
});
test('truck cannot submit cargo lots',()=>{
 assert.equal(listingSchema.safeParse({...input,kind:'truck',cargo_lots:[lot(0,2)]}).success,false);
});
test('legacy cargo uses one lot and two endpoint stops without data loss',()=>{
 const legacy={...input,stops:undefined};
 assert.equal(listingSchema.safeParse(legacy).success,true);
 assert.equal(listingStops(legacy).length,2);
 assert.deepEqual(listingLots(legacy),[{...lot(0,1),title:input.title}]);
});
test('route guide points change the road path without becoming cargo stops',()=>{
 const guides=[{segment:0,point:[65.4,40.2]},{segment:1,point:[66.6,40.2]}];
 assert.deepEqual(listingRoutePoints({...input,route_guides:guides}),[stops[0].point,guides[0].point,stops[1].point,guides[1].point,stops[2].point]);
 assert.equal(listingStops({...input,route_guides:guides}).length,3);
 assert.equal(listingSchema.safeParse({...input,route_guides:guides}).success,true);
 assert.equal(listingSchema.safeParse({...input,route_guides:[{segment:2,point:[66.6,40.2]}]}).success,false);
});
const listing={...input,owner_id:'shipper',status:'active',expires_at:new Date(Date.now()+86400000).toISOString(),position:stops[0].point,route:stops.map(s=>s.point),free_weight:8,free_volume:10,free_length:3};
const truck={...listing,kind:'truck',owner_id:'driver',weight:20,volume:60,length:13,free_weight:0,free_volume:0,free_length:0};
test('server-verified segment capacity is not rejected by global minimum',()=>{
 assert.equal(matchCargo(truck,listing),null);
 assert.ok(matchCargo(truck,listing,15,true));
});
test('matching checks intermediate stops and their order',()=>{
 assert.equal(matchCargo(truck,{...listing,stops:[stops[0],{...stops[1],point:[66,42]},stops[2]]},15,true),null);
 assert.equal(matchCargo(truck,{...listing,stops:[stops[1],stops[0],stops[2]]},15,true),null);
});
test('matching rejects incompatible loading, temperature and departure',()=>{
 assert.equal(matchCargo(truck,{...listing,loading:'side'},15,true),null);
 assert.equal(matchCargo({...truck,body:'ref',temp_min:-10,temp_max:0},{...listing,body:'ref',temp_min:-20,temp_max:0},15,true),null);
 assert.equal(matchCargo(truck,{...listing,departure:new Date(Date.now()+3*86400000).toISOString()},15,true),null);
});
const data={route:{legs:[{status:'OK',steps:[{length:85000,polyline:{points:[[40,65],[40,66]]}},{duration:30}]},{status:'OK',steps:[{length:85000,polyline:{points:[[40,66],[40,67]]}}]}]}};
test('routing swaps coordinates, deduplicates boundaries and accepts waiting steps',()=>{
 assert.deepEqual(parseRoadResponse(data,stops.map(s=>s.point)),{route:[[65,40],[66,40],[67,40]],route_kind:'road',distance_km:170});
});
test('routing rejects missing legs, invalid geometry and partial routes',()=>{
 for(const invalid of [{},{route:{legs:[]}},{route:{legs:[{status:'FAIL',steps:[]}]}}])assert.equal(parseRoadResponse(invalid,stops.map(s=>s.point)),null);
 const bad=structuredClone(data);bad.route.legs[0].steps[0].polyline.points[0][0]=NaN;
 assert.equal(parseRoadResponse(bad,stops.map(s=>s.point)),null);
});
test('missing key, provider failure and network errors preserve every waypoint',async()=>{
 const points=stops.map(s=>s.point);
 for(const fetcher of [async()=>({ok:false}),async()=>{throw new Error('Offline');},async()=>({ok:true,json:async()=>({})})]){
  const result=await road(points,'test-key',fetcher);assert.equal(result.route_kind,'approximate');assert.deepEqual(result.route,points);
 }
 const result=await road(points,'',async()=>{throw new Error('must not call');});assert.equal(result.route_kind,'approximate');
});
test('new listings reject a straight-line fallback when road routing is unavailable',async()=>{
 await assert.rejects(()=>requiredRoad(stops.map(s=>s.point),'',async()=>{throw new Error('must not call');}),error=>error.code==='ROUTING_UNAVAILABLE');
 const result=await requiredRoad(stops.map(s=>s.point),'test-key',async()=>({ok:true,json:async()=>data}));
 assert.equal(result.route_kind,'road');assert.equal(result.distance_km,170);
});

test('routing reports configuration, authorization and quota failures without losing the reason',async()=>{
 const points=stops.map(s=>s.point);
 await assert.rejects(()=>requiredRoad(points,'  '),e=>e.reason==='NOT_CONFIGURED'&&e.status===503);
 for(const [status,reason] of [[401,'AUTH'],[403,'AUTH'],[429,'LIMIT'],[500,'PROVIDER']]){
  await assert.rejects(()=>requiredRoad(points,'test-secret',async()=>({ok:false,status})),e=>e.code==='ROUTING_UNAVAILABLE'&&e.reason===reason&&e.status===503&&!e.message.includes('test-secret'));
 }
 await assert.rejects(()=>requiredRoad(points,'key',async()=>({ok:true,json:async()=>({route:{legs:[{status:'FAIL'}]}})})),e=>e.reason==='NO_ROUTE'&&e.status===422);
});
test('a route must visit the intermediate stop, not merely its endpoints',()=>{
 const bad=structuredClone(data);bad.route.legs[0].steps[0].polyline.points[1]=[42,66];bad.route.legs[1].steps[0].polyline.points[0]=[42,66];
 assert.equal(parseRoadResponse(bad,stops.map(s=>s.point)),null);
 assert.equal(parseRoadResponse({route:{legs:[null,null]}},stops.map(s=>s.point)),null);
});
test('removing or reordering a stop preserves cargo for explicit correction',()=>{
 const lots=[lot(0,1),lot(1,2)];
 const next=remapCargoLots(lots,stops,[stops[0],stops[2]]);
 assert.equal(next.length,2);assert.equal(next[0].dropoff_stop,-1);assert.equal(next[1].pickup_stop,-1);
 assert.equal(next[0].weight,lots[0].weight);
 const reordered=remapCargoLots(lots,stops,[stops[1],stops[0],stops[2]]);
 assert.equal(reordered[0].pickup_stop,1);assert.equal(reordered[0].dropoff_stop,0);
});
test('draft restoration rejects wrong types and unknown fields, preserving defaults',()=>{
 assert.deepEqual(restoreDraftFields({title:'',weight:'4',urgent:false},{title:'Mebel',weight:null,urgent:'yes',extra:'ignored'}),{title:'Mebel',weight:'4',urgent:false});
 assert.equal(draftLotSchema.safeParse({...lot(0,1),title:'',weight:0,dropoff_stop:-1}).success,true,'unfinished cargo remains recoverable from a draft');
});
test('date validation catches expired drafts and invalid dates before submission',()=>{
 const now=Date.now();assert.throws(()=>departureISO('',now));assert.throws(()=>departureISO('invalid',now));
 assert.throws(()=>departureISO(new Date(now-86400000).toISOString(),now));assert.throws(()=>departureISO(new Date(now+31*86400000).toISOString(),now));
 assert.equal(departureISO(new Date(now+3600000).toISOString(),now),new Date(now+3600000).toISOString());
 assert.notEqual(routeKey([[65,40],[66,40]]),routeKey([[65,40],[67,40]]));
});
