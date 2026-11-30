import { distance, type Point } from '../src/domain.js';

export type RouteResult = { route:Point[]; route_kind:'road'|'approximate'; distance_km:number };
export type RoutingReason='NOT_CONFIGURED'|'AUTH'|'LIMIT'|'NO_ROUTE'|'PROVIDER'|'NETWORK';
const routingMessages:Record<RoutingReason,string>={
 NOT_CONFIGURED:"Marshrut xizmati hali sozlanmagan. Administrator Router API kalitini ulashi kerak.",
 AUTH:"Marshrut xizmati kaliti Yandex tomonidan qabul qilinmadi. Administrator Router API ruxsati va kalit cheklovlarini tekshirishi kerak.",
 LIMIT:"Marshrut xizmati so‘rovlar limiti tugagan. Birozdan keyin qayta urinib ko‘ring.",
 NO_ROUTE:"Tanlangan bekatlar orasida avtomobil yo‘li topilmadi. Nuqtalarni avtomobil yo‘liga yaqinroq belgilang.",
 PROVIDER:"Yandex marshrut xizmati vaqtincha javob bermayapti. Keyinroq qayta urinib ko‘ring.",
 NETWORK:"Marshrut xizmatiga ulanish amalga oshmadi. Qayta hisoblashni bosing."
};
export class RoutingUnavailableError extends Error {
 readonly code='ROUTING_UNAVAILABLE';
 constructor(public reason:RoutingReason='PROVIDER'){super(routingMessages[reason]);}
 get status(){return this.reason==='NO_ROUTE'?422:503;}
}
const coordinate=(p:unknown):p is Point=>Array.isArray(p)&&p.length===2&&p.every(n=>typeof n==='number'&&Number.isFinite(n))&&Math.abs(p[0])<=90&&Math.abs(p[1])<=180;

// Router API returns [latitude, longitude]; the application stores [longitude, latitude].
// https://yandex.com/maps-api/docs/router-api/response.html
export function parseRoadResponse(data:unknown,points:Point[]):RouteResult|null{
  const legs=(data as {route?:{legs?:unknown}})?.route?.legs;
  if(!Array.isArray(legs)||legs.length!==points.length-1)return null;
  const route:Point[]=[];let meters=0;
  for(const [index,leg] of legs.entries()){
    if(!leg||leg.status!=='OK'||!Array.isArray(leg.steps))return null;
    const segment:Point[]=[];
    for(const step of leg.steps){
      if(!step||typeof step!=='object')return null;
      // A waiting step may omit both length and geometry.
      if(step.length!==undefined&&(typeof step.length!=='number'||!Number.isFinite(step.length)||step.length<0))return null;
      meters+=step.length||0;
      if(!step.polyline){if(step.length>0)return null;continue;}
      if(!Array.isArray(step.polyline.points)||!step.polyline.points.every(coordinate))return null;
      for(const [lat,lng] of step.polyline.points){
        segment.push([lng,lat]);
        const previous=route.at(-1);
        if(!previous||previous[0]!==lng||previous[1]!==lat)route.push([lng,lat]);
      }
    }
    // Validate every intermediate stop, not just the overall start and finish.
    if(segment.length<2||distance(segment[0],points[index])>2||distance(segment.at(-1)!,points[index+1])>2)return null;
  }
  if(route.length<2||meters<=0||distance(route[0],points[0])>2||distance(route.at(-1)!,points.at(-1)!)>2)return null;
  return {route,route_kind:'road',distance_km:Math.round(meters/100)/10};
}

export async function road(points:Point[],key=process.env.YANDEX_ROUTER_API_KEY,request:typeof fetch=fetch):Promise<RouteResult>{
  const fallback:RouteResult={route:points,route_kind:'approximate',distance_km:Math.round(points.slice(1).reduce((sum,p,i)=>sum+distance(points[i],p),0)*10)/10};
  try{return await requiredRoad(points,key,request);}catch{return fallback;}
}

export async function requiredRoad(points:Point[],key=process.env.YANDEX_ROUTER_API_KEY,request:typeof fetch=fetch):Promise<RouteResult>{
 const apiKey=key?.trim();
 if(!apiKey)throw new RoutingUnavailableError('NOT_CONFIGURED');
 try{
  const query=new URLSearchParams({apikey:apiKey,waypoints:points.map(p=>`${p[1]},${p[0]}`).join('|'),mode:'driving'});
  const headers:Record<string,string>={};
  // Domain restrictions are checked against the application's own Referer.
  if(process.env.APP_URL)headers.Referer=new URL(process.env.APP_URL).origin+'/';
  const response=await request('https://api.routing.yandex.net/v2/route?'+query,{headers,signal:AbortSignal.timeout(8000)});
  if(response.status===401||response.status===403)throw new RoutingUnavailableError('AUTH');
  if(response.status===429)throw new RoutingUnavailableError('LIMIT');
  if(!response.ok)throw new RoutingUnavailableError('PROVIDER');
  const data=await response.json();
  if(data?.route?.legs?.some((leg:{status?:string}|null)=>leg&&leg.status&&leg.status!=='OK'))throw new RoutingUnavailableError('NO_ROUTE');
  const result=parseRoadResponse(data,points);
  if(!result)throw new RoutingUnavailableError('PROVIDER');
  return result;
 }catch(error){
  if(error instanceof RoutingUnavailableError)throw error;
  throw new RoutingUnavailableError('NETWORK');
 }
}
