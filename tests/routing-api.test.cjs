const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const modules=process.env.LOCAL_NODE_MODULES||path.resolve('node_modules');
const ts=require(path.join(modules,'typescript'));
const savedEnv={...process.env},savedFetch=global.fetch;
process.env.DATABASE_URL='test-only';process.env.APP_URL='https://example.test';process.env.YANDEX_ROUTER_API_KEY='test-router-key';
const queries=[];
const sql=async strings=>{
 const query=strings.join('?');queries.push(query);
 if(query.includes('FROM sessions'))return [{id:'00000000-0000-4000-8000-000000000002',name:'Test',role:'driver',phone_verified_at:'yes',onboarding_complete:true}];
 if(query.includes('FROM admin_sessions'))return [{id:'admin-id',username:'admin',name:'Administrator',super_admin:true}];
 if(query.includes('RETURNING hits'))return [{hits:1}];
 return [];
};
sql.transaction=async queries=>Promise.all(queries);
const originalResolve=Module._resolveFilename,originalLoad=Module._load;
Module._resolveFilename=function(name,parent,...rest){
 if(name==='zod')return originalResolve.call(this,path.join(modules,name),parent,...rest);
 if(name.startsWith('.')&&name.endsWith('.js')&&parent?.filename.endsWith('.ts')){
  const target=path.resolve(path.dirname(parent.filename),name.slice(0,-3)+'.ts');if(fs.existsSync(target))return target;
 }return originalResolve.call(this,name,parent,...rest);
};
Module._load=function(name,parent,...rest){return name==='@neondatabase/serverless'?{neon:()=>sql}:originalLoad.call(this,name,parent,...rest)};
require.extensions['.ts']=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,filename);
const handler=require('../api/handler.ts').default;
const points=[[65,40],[66,40],[67,40]];
async function request(action='route-preview',body={points},authorization='Bearer fake-session',adminToken){
 let result;
 const res={statusCode:200,setHeader(){},end(value){result=JSON.parse(value)}};
 await handler({url:'/api?action='+action,method:'POST',headers:{origin:'https://example.test','content-type':'application/json',authorization,'x-admin-token':adminToken},body},res);
 return {status:res.statusCode,body:result};
}
after(()=>{global.fetch=savedFetch;for(const key of ['DATABASE_URL','APP_URL','YANDEX_ROUTER_API_KEY']){if(savedEnv[key]===undefined)delete process.env[key];else process.env[key]=savedEnv[key]}});

test('Router 401 becomes explicit provider 503, not a database conflict or expired login',async()=>{
 global.fetch=async(url,options)=>{assert.ok(url.startsWith('https://api.routing.yandex.net/'));assert.equal(options.headers.Referer,'https://example.test/');return {ok:false,status:401}};
 const result=await request();assert.equal(result.status,503);assert.equal(result.body.code,'ROUTING_UNAVAILABLE');assert.equal(result.body.reason,'AUTH');assert.ok(!JSON.stringify(result).includes('test-router-key'));
});
test('missing server key does not call a provider or return 409',async()=>{
 process.env.YANDEX_ROUTER_API_KEY='';global.fetch=async()=>{throw new Error('must not call')};
 const result=await request();assert.equal(result.status,503);assert.equal(result.body.reason,'NOT_CONFIGURED');process.env.YANDEX_ROUTER_API_KEY='test-router-key';
});
test('routing diagnostics require a separate administrator session',async()=>{
 let calls=0;global.fetch=async()=>{calls++;return {ok:false,status:401}};
 assert.equal((await request('admin-routing-check',{})).status,401);assert.equal(calls,0);
 const result=await request('admin-routing-check',{},'Bearer fake-session','fake-admin-session');
 assert.equal(result.status,503);assert.equal(result.body.reason,'AUTH');assert.equal(calls,1);
});
test('listing creation uses the same routing validation and never inserts on provider failure',async()=>{
 global.fetch=async()=>({ok:false,status:401});queries.length=0;
 const body={id:'00000000-0000-4000-8000-000000000003',kind:'truck',title:'Test truck',origin:'Toshkent',destination:'Samarqand',pickup:points[0],dropoff:points[2],weight:20,volume:86,length:13.6,body:'tent',vehicle:'fura',payment:'cash',price:0,payment_term:'Kelishiladi',departure:new Date(Date.now()+3600000).toISOString(),dogruz:true,urgent:false,description:'',plate:'',loading:'rear',temp_min:null,temp_max:null};
 const result=await request('listings',body);assert.equal(result.status,503);assert.equal(result.body.reason,'AUTH');assert.equal(queries.some(q=>q.includes('INSERT INTO listings')),false);
});
test('valid provider data is returned as a verified road while authentication stays mandatory',async()=>{
 let calls=0;global.fetch=async()=>{calls++;return {ok:true,json:async()=>({route:{legs:[{status:'OK',steps:[{length:85000,polyline:{points:[[40,65],[40,66]]}}]},{status:'OK',steps:[{length:85000,polyline:{points:[[40,66],[40,67]]}}]}]}})}};
 const unauthenticated=await request('route-preview',{points},'');assert.equal(unauthenticated.status,401);assert.equal(calls,0);
 const result=await request();assert.equal(result.status,200);assert.deepEqual(result.body.route,points);assert.equal(result.body.route_kind,'road');assert.equal(result.body.distance_km,170);
});
