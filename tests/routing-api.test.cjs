const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const modules=process.env.LOCAL_NODE_MODULES||path.resolve('node_modules');
const ts=require(path.join(modules,'typescript'));
const savedEnv={...process.env},savedFetch=global.fetch;
process.env.DATABASE_URL='test-only';process.env.APP_URL='https://example.test';
const queries=[];let listingFailure;
const sql=async(strings,...values)=>{
 const query=strings.join('?');queries.push(query);
 if(listingFailure&&query.includes('INSERT INTO listings'))throw listingFailure;
 if(query.includes('FROM sessions'))return [{id:'00000000-0000-4000-8000-000000000002',name:'Test',role:'driver',phone_verified_at:'yes',onboarding_complete:true}];
 if(query.includes('RETURNING hits'))return [{hits:1}];
 if(query.includes('INSERT INTO listings'))return [{
  id:values[0],owner_id:values[1],kind:values[2],title:values[3],origin:values[4],destination:values[5],
  pickup:JSON.parse(values[6]),dropoff:JSON.parse(values[7]),position:JSON.parse(values[8]),
  stops:JSON.parse(values[9]),route_guides:JSON.parse(values[10]),cargo_lots:JSON.parse(values[11]),
  route:JSON.parse(values[12]),route_kind:values[13],distance_km:values[14],weight:values[15],volume:values[16],length:values[17],
  free_weight:values[18],free_volume:values[19],free_length:values[20],body:values[21],vehicle:values[22],payment:values[23],payment_term:values[24],price:values[25],departure:values[26],expires_at:values[27],dogruz:values[28],urgent:values[29],description:values[30],plate:values[31],loading:values[32],temp_min:values[33],temp_max:values[34],status:'active',created_at:new Date().toISOString()
 }];
 return [];
};
sql.transaction=async values=>Promise.all(values);
const originalResolve=Module._resolveFilename,originalLoad=Module._load;
Module._resolveFilename=function(name,parent,...rest){
 if(name==='zod')return originalResolve.call(this,path.join(modules,name),parent,...rest);
 if(name.startsWith('.')&&name.endsWith('.js')&&parent?.filename.endsWith('.ts')){const target=path.resolve(path.dirname(parent.filename),name.slice(0,-3)+'.ts');if(fs.existsSync(target))return target;}
 return originalResolve.call(this,name,parent,...rest);
};
Module._load=function(name,parent,...rest){return name==='@neondatabase/serverless'?{neon:()=>sql}:originalLoad.call(this,name,parent,...rest)};
require.extensions['.ts']=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,filename);
const handler=require('../api/handler.ts').default;
const points=[[65,40],[66,40],[67,40]];
const listingBody={id:'00000000-0000-4000-8000-000000000003',kind:'truck',title:'Test truck',origin:'A ombor',destination:'C ombor',pickup:points[0],dropoff:points[2],stops:[{label:'A ombor',point:points[0],note:''},{label:'B ombor',point:points[1],note:''},{label:'C ombor',point:points[2],note:''}],weight:20,volume:86,length:13.6,body:'tent',vehicle:'fura',payment:'cash',price:0,payment_term:'Kelishiladi',departure:new Date(Date.now()+3600000).toISOString(),dogruz:true,urgent:false,description:'',plate:'',loading:'rear',temp_min:null,temp_max:null};
async function request(action,method='POST',body=listingBody,authorization='Bearer fake-session'){
 let result;const res={statusCode:200,setHeader(){},end(value){result=JSON.parse(value)}};
 await handler({url:'/api?action='+action,method,headers:{origin:'https://example.test','content-type':'application/json',authorization},body},res);
 return {status:res.statusCode,body:result};
}
after(()=>{global.fetch=savedFetch;for(const key of ['DATABASE_URL','APP_URL','ROUTING_BASE_URL']){if(savedEnv[key]===undefined)delete process.env[key];else process.env[key]=savedEnv[key]}});

test('listing creation stores the client road geometry without replacing it or calling a Router API',async()=>{
 let fetchCalls=0;global.fetch=async()=>{fetchCalls++;throw new Error('Router API must not be called')};queries.length=0;
 const geometry=[points[0],[65.5,40.1],points[1],[66.5,40.2],points[2]];
 process.env.ROUTING_BASE_URL='https://routing.test/publish';
 global.fetch=async()=>new Response(JSON.stringify({code:'Ok',routes:[{distance:190000,geometry:{coordinates:geometry}}]}));
 const signed=await request('routes','POST',{points});assert.equal(signed.status,200);
 global.fetch=async()=>{fetchCalls++;throw new Error('Publishing must use the signed route')};
 const result=await request('listings','POST',{...listingBody,route_geometry:geometry,route_token:signed.body.routes[0].route_token,distance_km:1});
 assert.equal(result.status,201);assert.equal(result.body.item.route_kind,'road');assert.deepEqual(result.body.item.route,geometry);assert.ok(result.body.item.distance_km>100);assert.equal(fetchCalls,0);
 assert.equal(queries.some(query=>query.includes('INSERT INTO listings')),true);
});
test('missing geometry uses an approximate fallback while invalid supplied roads are rejected',async()=>{
 queries.length=0;
 const fallback=await request('listings','POST',listingBody);assert.equal(fallback.status,201);assert.equal(fallback.body.item.route_kind,'approximate');
 assert.equal(queries.some(query=>query.includes('INSERT INTO listings')),true);
 queries.length=0;
 const invalid=await request('listings','POST',{...listingBody,route_geometry:[points[0],[66,41],points[2]]});assert.equal(invalid.status,400);
 assert.equal(queries.some(query=>query.includes('INSERT INTO listings')),false);
});

test('OSRM receives ordered vias, caches geometry and returns a signed road',async()=>{
 process.env.ROUTING_BASE_URL='https://routing.test/success';let calls=0;
 global.fetch=async value=>{
  calls++;const url=new URL(value);
  assert.match(url.pathname,/65,40;66,40;67,40$/);
  assert.equal(url.searchParams.get('alternatives'),'false');
  assert.equal(url.searchParams.get('geometries'),'geojson');
  return new Response(JSON.stringify({code:'Ok',routes:[{distance:175000,duration:10000,geometry:{coordinates:points}}]}));
 };
 const result=await request('routes','POST',{points});assert.equal(result.status,200);
 assert.equal(result.body.routes.length,1);assert.ok(result.body.routes[0].route_token);
 assert.deepEqual(result.body.routes[0].route,points);
 await request('routes','POST',{points});assert.equal(calls,1);
 const route=result.body.routes[0];
 const saved=await request('listings','POST',{...listingBody,route_geometry:route.route,route_token:route.route_token,distance_km:1});
 assert.equal(saved.status,201);assert.equal(saved.body.item.distance_km,175);
});

test('OSRM failures distinguish disconnected roads, off-road points and invalid provider geometry',async()=>{
 for(const [code,status,messageCode] of [['NoRoute',200,'ROUTE_NOT_FOUND'],['NoSegment',400,'ROUTE_POINT_OFF_ROAD']]){
  process.env.ROUTING_BASE_URL='https://routing.test/'+code;
  global.fetch=async()=>new Response(JSON.stringify({code}),{status});
  const result=await request('routes','POST',{points});
  assert.equal(result.status,422);assert.equal(result.body.code,messageCode);
 }
 process.env.ROUTING_BASE_URL='https://routing.test/invalid-geometry';
 global.fetch=async()=>new Response(JSON.stringify({code:'Ok',routes:[{distance:175000,geometry:{coordinates:[[60,40],[61,40]]}}]}));
 const result=await request('routes','POST',{points});
 assert.equal(result.status,502);assert.equal(result.body.code,'ROUTING_INVALID_GEOMETRY');
});

test('missing listing schema is logged with a stable migration error code',async()=>{
 const savedError=console.error,logs=[];console.error=(...args)=>logs.push(args);
 listingFailure=Object.assign(new Error('column "private_handling" of relation "listings" does not exist'),{code:'42703'});
 try{
  process.env.ROUTING_BASE_URL='https://routing.test/schema';
  global.fetch=async()=>new Response(JSON.stringify({code:'Ok',routes:[{distance:175000,geometry:{coordinates:points}}]}));
  const signed=await request('routes','POST',{points});
  const result=await request('listings','POST',{...listingBody,route_geometry:points,route_token:signed.body.routes[0].route_token});
  assert.equal(result.status,503);assert.equal(result.body.code,'DATABASE_SCHEMA_OUTDATED');
  assert.equal(logs[0][1].code,'42703');assert.match(logs[0][1].message,/private_handling/);
  assert.doesNotMatch(result.body.error,/private_handling/);
 }finally{listingFailure=undefined;console.error=savedError;}
});
test('obsolete route-preview endpoint is unavailable and never calls an external provider',async()=>{
 let fetchCalls=0;global.fetch=async()=>{fetchCalls++;throw new Error('must not call')};
 const result=await request('route-preview','POST',{points});assert.equal(result.status,404);assert.equal(fetchCalls,0);
});
test('public config no longer advertises or requires a Router integration',async()=>{
 global.fetch=async()=>{throw new Error('must not call')};
 const result=await request('config','GET',undefined,'');assert.equal(result.status,200);assert.equal(Object.hasOwn(result.body,'routing'),false);
});
