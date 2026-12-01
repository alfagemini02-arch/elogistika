import { z } from 'zod';
import { distance, pointSchema, type Point } from './domain.js';

export type RoadRoute={route:Point[];route_kind:'road';distance_km:number};
export const roadGeometrySchema=z.array(pointSchema).min(2).max(30000);

// Validate client-built geometry again on the server; never trust a submitted distance.
// This checks shape and waypoint coverage, not a provider signature or truck restrictions.
export function roadRoute(geometry:unknown,waypoints:Point[]):RoadRoute{
 const route=roadGeometrySchema.parse(geometry);
 if(waypoints.length<2||distance(route[0],waypoints[0])>1||distance(route.at(-1)!,waypoints.at(-1)!)>1)
  throw new Error('Marshrut manzillarga mos kelmadi. Nuqtalarni avtomobil yo‘liga yaqinroq belgilang.');
 let cursor=0;
 for(const point of waypoints){
  const next=route.findIndex((candidate,index)=>index>=cursor&&distance(candidate,point)<=1);
  if(next<0)throw new Error('Marshrut barcha bekatlardan ketma-ket o‘tishi kerak. Qayta hisoblang.');
  cursor=next;
 }
 const km=route.slice(1).reduce((sum,point,index)=>sum+distance(route[index],point),0);
 if(!Number.isFinite(km)||km<=0||km>10000)throw new Error('Marshrut uzunligi noto‘g‘ri. Qayta hisoblang.');
 return {route,route_kind:'road',distance_km:Math.round(km*10)/10};
}
