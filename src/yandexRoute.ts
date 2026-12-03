import { type Point } from './domain';
import { roadRoute, type RoadRoute } from './roadRoute';
import type { RouteGuide, Stop } from './domain';

type RoutePoint=Point|{type:'wayPoint'|'viaPoint';point:Point};
export function roadWaypoints(stops:Stop[],guides:RouteGuide[]):RoutePoint[]{
 return stops.flatMap((stop,segment):RoutePoint[]=>[
  {type:'wayPoint',point:stop.point},
  ...guides.filter(guide=>guide.segment===segment).map(guide=>({type:'viaPoint' as const,point:guide.point}))
 ]);
}

type Path={geometry:{getCoordinates:()=>Point[]}};
type RouteResult={getPaths:()=>{each:(visit:(path:Path)=>void)=>void};getTime?:()=>number};
type RouteSdk={ready:(done:()=>void,failed?:(error:unknown)=>void)=>void;route:(points:RoutePoint[],options:Record<string,unknown>)=>PromiseLike<RouteResult>};
let loader:Promise<RouteSdk>|null=null;
const cache=new Map<string,Promise<RoadRoute>>();
const sdkGlobal=()=> (window as typeof window&{elogistikaRoutes?:RouteSdk}).elogistikaRoutes;

function timeout<T>(task:PromiseLike<T>,ms:number,message:string):Promise<T>{
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(new Error(message)),ms);
  Promise.resolve(task).then(value=>{clearTimeout(timer);resolve(value);},error=>{clearTimeout(timer);reject(error);});
 });
}

export function loadRoadSdk(key:string):Promise<RouteSdk>{
 if(loader)return loader;
 let script:HTMLScriptElement|undefined;
 loader=timeout(new Promise<RouteSdk>((resolve,reject)=>{
  const ready=()=>{const sdk=sdkGlobal();if(!sdk){reject(new Error('Marshrut moduli yuklanmadi.'));return;}sdk.ready(()=>resolve(sdk),reject);};
  if(sdkGlobal()){ready();return;}
  script=document.createElement('script');script.async=true;
  // JS API 2.1 has built-in road routing with the existing JavaScript Maps key.
  // Use a separate namespace and explicit coordinate order alongside the v3 map.
  script.src=`https://api-maps.yandex.ru/2.1/?apikey=${encodeURIComponent(key)}&lang=ru_RU&coordorder=longlat&ns=elogistikaRoutes&load=route`;
  script.onload=ready;script.onerror=()=>reject(new Error('Marshrut moduli yuklanmadi. Internet ulanishini tekshiring.'));
  document.head.appendChild(script);
 }),12000,'Marshrut moduli javob bermadi. Qayta urinib ko‘ring.').catch(error=>{script?.remove();loader=null;throw error;});
 return loader;
}

export function buildRoadRoute(key:string,points:RoutePoint[]):Promise<RoadRoute>{
 if(!key)return Promise.reject(new Error('Xarita kaliti sozlanmagan.'));
 const id=key+JSON.stringify(points);
 const existing=cache.get(id);if(existing)return existing;
 const pending=(async()=>{
  const sdk=await loadRoadSdk(key);
  const result=await timeout(sdk.route(points,{routingMode:'auto',multiRoute:false,searchCoordOrder:'longlat',reverseGeocoding:false}),15000,'Marshrut javobi kechikdi. Qayta hisoblashni bosing.');
  const geometry:Point[]=[];
  result.getPaths().each(path=>{
   for(const coordinate of path.geometry.getCoordinates()){
    const point:Point=[Number(coordinate[0].toFixed(6)),Number(coordinate[1].toFixed(6))];
    const last=geometry.at(-1);
    if(!last||last[0]!==point[0]||last[1]!==point[1])geometry.push(point);
   }
  });
  const route=roadRoute(geometry,points.map(point=>Array.isArray(point)?point:point.point));
  const seconds=result.getTime?.();
  return typeof seconds==='number'&&Number.isFinite(seconds)&&seconds>=0?{...route,duration_seconds:seconds}:route;
 })().catch(error=>{cache.delete(id);throw error instanceof Error?error:new Error('Avtomobil marshruti topilmadi. Nuqtalarni yo‘lga yaqinroq belgilang va qayta hisoblang.');});
 cache.set(id,pending);
 if(cache.size>24)cache.delete(cache.keys().next().value!);
 return pending;
}
