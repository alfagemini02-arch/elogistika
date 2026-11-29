import { distance, type Point } from '../src/domain.js';

export type RouteResult = { route:Point[]; route_kind:'road'|'approximate'; distance_km:number };
export class RoutingUnavailableError extends Error { readonly code='ROUTING_UNAVAILABLE'; constructor(){super('ROUTING_UNAVAILABLE');} }
const coordinate=(p:unknown):p is Point=>Array.isArray(p)&&p.length===2&&p.every(n=>typeof n==='number'&&Number.isFinite(n))&&Math.abs(p[0])<=90&&Math.abs(p[1])<=180;

// Router API returns [latitude, longitude]; the application stores [longitude, latitude].
// https://yandex.com/maps-api/docs/router-api/response.html
export function parseRoadResponse(data:unknown,points:Point[]):RouteResult|null{
  const legs=(data as {route?:{legs?:unknown}})?.route?.legs;
  if(!Array.isArray(legs)||legs.length!==points.length-1)return null;
  const route:Point[]=[];let meters=0;
  for(const leg of legs){
    if(leg.status!=='OK'||!Array.isArray(leg.steps))return null;
    const start=route.length;
    for(const step of leg.steps){
      // A waiting step may omit both length and geometry.
      if(step.length!==undefined&&(typeof step.length!=='number'||!Number.isFinite(step.length)||step.length<0))return null;
      meters+=step.length||0;
      if(!step.polyline){if(step.length>0)return null;continue;}
      if(!Array.isArray(step.polyline.points)||!step.polyline.points.every(coordinate))return null;
      for(const [lat,lng] of step.polyline.points){
        const previous=route.at(-1);
        if(!previous||previous[0]!==lng||previous[1]!==lat)route.push([lng,lat]);
      }
    }
    if(route.length===start)return null;
  }
  if(route.length<2||meters<=0||distance(route[0],points[0])>2||distance(route.at(-1)!,points.at(-1)!)>2)return null;
  return {route,route_kind:'road',distance_km:Math.round(meters/100)/10};
}

export async function road(points:Point[],key=process.env.YANDEX_ROUTER_API_KEY,request:typeof fetch=fetch):Promise<RouteResult>{
  const fallback:RouteResult={route:points,route_kind:'approximate',distance_km:Math.round(points.slice(1).reduce((sum,p,i)=>sum+distance(points[i],p),0)*10)/10};
  if(!key)return fallback;
  try{
    const query=new URLSearchParams({apikey:key,waypoints:points.map(p=>`${p[1]},${p[0]}`).join('|'),mode:'driving'});
    const response=await request('https://api.routing.yandex.net/v2/route?'+query,{signal:AbortSignal.timeout(8000)});
    if(!response.ok)return fallback;
    return parseRoadResponse(await response.json(),points)||fallback;
  }catch{return fallback;}
}

export async function requiredRoad(points:Point[],key=process.env.YANDEX_ROUTER_API_KEY,request:typeof fetch=fetch):Promise<RouteResult>{
 const result=await road(points,key,request);
 if(result.route_kind!=='road')throw new RoutingUnavailableError();
 return result;
}
