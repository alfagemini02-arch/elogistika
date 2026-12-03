const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const modules=process.env.LOCAL_NODE_MODULES||path.resolve('node_modules');
const ts=require(path.join(modules,'typescript'));
const originalResolve=Module._resolveFilename;
Module._resolveFilename=function(name,parent,...rest){
 if(name==='zod')return originalResolve.call(this,path.join(modules,name),parent,...rest);
 if(name.startsWith('.')&&name.endsWith('.js')&&parent?.filename.endsWith('.ts')){
  const file=path.resolve(path.dirname(parent.filename),name.slice(0,-3)+'.ts');if(fs.existsSync(file))return file;
 }
 return originalResolve.call(this,name,parent,...rest);
};
require.extensions['.ts']=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,filename);
const {roadRoute}=require('../src/roadRoute.ts');
const {insertRouteGuide,reorderRouteGuides,routePointsFromStops}=require('../src/domain.ts');
const points=[[69.24,41.3],[69.245,41.298],[69.25,41.28],[69.3,41.29]];
const waypoints=[points[0],points.at(-1)];

test('reverse click order inserts shaping points between their nearest neighbours',()=>{
 const stops=[{point:[65,40]},{point:[69,40]},{point:[72,40]}];
 const far={point:[68,40],segment:0},middle={point:[67,40],segment:0},near={point:[66,40],segment:0};
 const other={point:[71,40],segment:1};
 let guides=[other];
 for(const guide of [far,middle,near])guides=insertRouteGuide(stops,guides,guide);
 assert.deepEqual(guides,[near,middle,far,other]);
 assert.deepEqual(routePointsFromStops(stops,guides),[stops[0].point,near.point,middle.point,far.point,stops[1].point,other.point,stops[2].point]);
 assert.deepEqual(reorderRouteGuides(stops,[far,middle,near,other]),guides);
 assert.deepEqual(stops.map(stop=>stop.point),[[65,40],[69,40],[72,40]],'loading stop order stays fixed');
 assert.deepEqual(insertRouteGuide(stops,[far,near],middle).filter(guide=>guide!==middle),[far,near],'manual guide order is preserved on insertion');
});

test('road validation preserves bends, recomputes length, rejects wrong coordinates and missing or reordered stops',()=>{
 assert.deepEqual(roadRoute(points,waypoints).route,points);
 assert.equal(roadRoute(points,waypoints).route_kind,'road');
 assert.throws(()=>roadRoute([[41.3,69.24],[41.29,69.3]],waypoints));
 assert.throws(()=>roadRoute(points,[[60,40],waypoints[1]]));
 assert.throws(()=>roadRoute(points,[waypoints[0],[68,40],waypoints[1]]));
 assert.throws(()=>roadRoute([[60,40],[61,40],[62,40],[63,40]],[[60,40],[62,40],[61,40],[63,40]]));
 assert.deepEqual(roadRoute([[60,40],[62,40]],[[60,40],[61,40],[62,40]]).route,[[60,40],[62,40]]);
});

test('a via can snap to the starting junction or match the first visit on a looping road',()=>{
 const straight=[[60,40],[62,40]];
 assert.deepEqual(roadRoute(straight,[[60,40],[60,40.005],[62,40]]).route,straight);
 const loop=[[60,40],[61,40.005],[62,40],[61,40],[60,41],[60,42]];
 assert.deepEqual(roadRoute(loop,[[60,40],[61,40],[62,40],[60,42]]).route,loop);
 assert.throws(()=>roadRoute(straight,[[60,40],[61,41],[62,40]]));
});

test('built-in Maps routing uses the JS key, longitude-first coordinates, joins all paths and deduplicates concurrent requests',async()=>{
 let calls=0;const scripts=[];
 global.window={};global.document={createElement:()=>({remove(){this.removed=true}}),head:{appendChild(script){scripts.push(script)}}};
 const {buildRoadRoute}=require('../src/yandexRoute.ts');
 const first=buildRoadRoute('existing-js-key',waypoints),second=buildRoadRoute('existing-js-key',waypoints);
 assert.equal(first,second);assert.equal(scripts.length,1);
 assert.match(scripts[0].src,/\/2\.1\//);assert.match(scripts[0].src,/apikey=existing-js-key/);
 assert.match(scripts[0].src,/coordorder=longlat/);assert.doesNotMatch(scripts[0].src,/api\.routing/);
 window.elogistikaRoutes={ready:done=>done(),route:async(input,options)=>{
  calls++;assert.deepEqual(input,waypoints);assert.equal(options.searchCoordOrder,'longlat');assert.equal(options.routingMode,'auto');
  return {getPaths:()=>({each:visit=>{visit({geometry:{getCoordinates:()=>points.slice(0,3)}});visit({geometry:{getCoordinates:()=>points.slice(2)}});}})};
 }};
 scripts[0].onload();
 const result=await first;assert.deepEqual(result.route,points);assert.equal(result.route_kind,'road');assert.equal(calls,1);
 assert.equal(await buildRoadRoute('existing-js-key',waypoints),result);
});

test('a failed road request can retry and never returns a straight fallback',async()=>{
 const {buildRoadRoute}=require('../src/yandexRoute.ts');
 window.elogistikaRoutes.route=async()=>{throw new Error('service failed')};
 await assert.rejects(buildRoadRoute('retry-key',waypoints),/service failed/);
 window.elogistikaRoutes.route=async()=>({getPaths:()=>({each:visit=>visit({geometry:{getCoordinates:()=>points}})})});
 assert.deepEqual((await buildRoadRoute('retry-key',waypoints)).route,points);
});
