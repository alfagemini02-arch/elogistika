import { z } from 'zod';
import { distance, pointSchema, type Point } from './domain.js';

export type RoadRoute={route:Point[];route_kind:'road';distance_km:number;duration_seconds?:number;route_id?:string;route_token?:string};
export const roadGeometrySchema=z.array(pointSchema).min(2).max(30000);

// Validate client-built geometry again on the server; never trust a submitted distance.
// This checks shape and waypoint coverage, not a provider signature or truck restrictions.
export function roadRoute(geometry:unknown,waypoints:Point[]):RoadRoute{
 const route=roadGeometrySchema.parse(geometry);
 if(waypoints.length<2||distance(route[0],waypoints[0])>1||distance(route.at(-1)!,waypoints.at(-1)!)>1)
  throw new Error('Marshrut manzillarga mos kelmadi. Nuqtalarni avtomobil yo‘liga yaqinroq belgilang.');
 const offsets=[0];
 for(let i=1;i<route.length;i++)offsets.push(offsets[i-1]+distance(route[i-1],route[i]));
 const km=offsets[offsets.length-1];
 if(!Number.isFinite(km)||km<=0||km>10000)throw new Error('Marshrut uzunligi noto‘g‘ri. Qayta hisoblang.');
 let previous=0;
 for(const [index,point] of waypoints.slice(1,-1).entries()){
  const scale=Math.cos(point[1]*Math.PI/180);
  let along:number|undefined;
  for(let i=1;i<route.length;i++){
   if(offsets[i]<previous)continue;
   const a=route[i-1],b=route[i],dx=(b[0]-a[0])*scale,dy=b[1]-a[1];
   const length=offsets[i]-offsets[i-1];
   const lower=length?Math.max(0,(previous-offsets[i-1])/length):0;
   const fraction=Math.max(lower,Math.min(1,((point[0]-a[0])*scale*dx+(point[1]-a[1])*dy)/(dx*dx+dy*dy||1)));
   const gap=(t:number)=>distance(point,[a[0]+(b[0]-a[0])*t,a[1]+dy*t]);
   if(gap(fraction)>1)continue;
   // Take the FIRST reachable occurrence, not the globally closest one.
   // Loops can visit a waypoint twice; choosing the later visit rejects valid vias.
   // Nearby points may legitimately snap to the same road junction or endpoint.
   let left=lower,right=fraction;
   if(gap(left)<=1)right=left;
   else for(let iteration=0;iteration<24;iteration++){
    const middle=(left+right)/2;
    if(gap(middle)<=1)right=middle;else left=middle;
   }
   along=offsets[i-1]+right*length;
   break;
  }
  if(along===undefined)throw new Error((index+2)+'-nuqta marshrutda mos tartibda topilmadi. Uni yo‘lga yaqinlashtiring.');
  previous=along;
 }
 return {route,route_kind:'road',distance_km:Math.round(km*10)/10};
}
