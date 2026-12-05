import { z } from 'zod';
import { pointSchema, stopSchema, vehiclePresetSchema, type Point, cities, distance } from './domain.js';

export const assetSchema=z.discriminatedUnion('kind',[
 z.object({kind:z.literal('vehicle'),data:vehiclePresetSchema}),
 z.object({kind:z.literal('address'),data:z.object({title:z.string().trim().min(2).max(100),stop:stopSchema,contact:z.string().max(160).default(''),hours:z.string().max(100).default('')})}),
 z.object({kind:z.literal('partner'),data:z.object({title:z.string().trim().min(2).max(100),user_id:z.uuid(),note:z.string().max(300).default('')})}),
 z.object({kind:z.literal('template'),data:z.object({title:z.string().trim().min(2).max(100),listing_id:z.uuid(),weekday:z.number().int().min(0).max(6),note:z.string().max(300).default('')})})
]);
export type Asset=z.infer<typeof assetSchema>&{id:string};
export const recordSchema=z.discriminatedUnion('kind',[
 z.object({kind:z.enum(['picked','dropped']),data:z.object({lot:z.number().int().min(0).max(23),note:z.string().trim().max(500).default('')})}),
 z.object({kind:z.enum(['wait_start','wait_end']),data:z.object({stop:z.number().int().min(0).max(11),note:z.string().trim().max(500).default('')})}),
 z.object({kind:z.literal('payment'),data:z.object({amount:z.number().int().min(1).max(1_000_000_000),note:z.string().trim().max(500).default('')})}),
 z.object({kind:z.literal('document'),data:z.object({title:z.string().trim().min(2).max(100),note:z.string().trim().max(500).default(''),photo:z.string().max(355000)})}),
 z.object({kind:z.literal('issue'),data:z.object({title:z.string().trim().min(5).max(150),note:z.string().trim().min(5).max(1500)})})
]);
export type TripRecord={id:string;booking_id:string;actor_id:string;kind:string;data:Record<string,any>;created_at:string;resolution?:string;resolved_at?:string};
export type Question={id:string;listing_id:string;title:string;asker_id:string;owner_id:string;asker_name:string;question:string;answer:string;created_at:string;updated_at:string};
export const nearbySchema=z.object({point:pointSchema,radius:z.number().min(1).max(150)});
export function mapPointLabel(point:Point){
 const nearest=Object.entries(cities).map(([name,p])=>({name,km:distance(p,point)})).sort((a,b)=>a.km-b.km)[0];
 return `${nearest.km<30?nearest.name+' atrofi':'Xaritada belgilangan joy'} · ${point[1].toFixed(5)}, ${point[0].toFixed(5)}`;
}
export function paymentSummary(total:number,records:TripRecord[]){
 const paid=records.filter(r=>r.kind==='payment').reduce((n,r)=>n+Number(r.data.amount||0),0);
 return {total,paid,remaining:Math.max(0,total-paid)};
}
