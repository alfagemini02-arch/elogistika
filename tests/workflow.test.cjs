const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const modules=process.env.LOCAL_NODE_MODULES||path.resolve('node_modules');
const ts=require(path.join(modules,'typescript'));
const resolve=Module._resolveFilename;
Module._resolveFilename=function(name,parent,...rest){
 if(name==='zod')return resolve.call(this,path.join(modules,name),parent,...rest);
 if(name.startsWith('.')&&name.endsWith('.js')&&parent?.filename.endsWith('.ts'))return resolve.call(this,name.slice(0,-3)+'.ts',parent,...rest);
 return resolve.call(this,name,parent,...rest);
};
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
const {workflowRequest}=require('../src/workflowServer.ts');
const {paymentSummary,recordSchema}=require('../src/workflow.ts');
const id='00000000-0000-4000-8000-000000000001';
const user={id,phone_verified:true,onboarding_complete:true};
const fail=(status,message)=>{throw Object.assign(new Error(message),{status})};
test('trip ledger uses booking status even when cargo is booked',async()=>{
 const sql=async parts=>parts.join('').includes('FROM bookings')?[{status:'booked',booking_status:'accepted',pickup:[65,40],dropoff:[66,40],origin:'A',destination:'B',title:'Yuk',weight:2,volume:4,length:2,cargo_lots:[]}]:[];
 const result=await workflowRequest(sql,'trip-records','GET',new URL('https://example.test/?id='+id),user,async()=>null,fail);
 assert.equal(result.lots.length,1);assert.equal(result.items.length,0);
});
test('pending bookings and unrelated accounts cannot open trip records',async()=>{
 for(const rows of [[],[{status:'active',booking_status:'pending'}]])await assert.rejects(workflowRequest(async()=>rows,'trip-records','GET',new URL('https://example.test/?id='+id),user,async()=>null,fail),e=>[403,404].includes(e.status));
});
test('payment summary counts only payments and record inputs reject invalid values',()=>{
 assert.deepEqual(paymentSummary(150000,[{kind:'payment',data:{amount:50000}},{kind:'issue',data:{amount:999}}]),{total:150000,paid:50000,remaining:100000});
 for(const input of [{kind:'payment',data:{amount:-1}},{kind:'picked',data:{lot:24}},{kind:'wait_end',data:{stop:-1}}])assert.equal(recordSchema.safeParse(input).success,false);
});
