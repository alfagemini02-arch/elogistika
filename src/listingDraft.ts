import { z } from 'zod';
import { cargoLotSchema, type CargoLot, type Point, type Stop } from './domain';

export const routeKey=(points:Point[])=>points.map(point=>point.join(',')).join('|');
export function localDateInput(date:Date){return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);}
export function departureISO(value:string,now=Date.now()){
 const time=new Date(value).getTime();
 if(!value||!Number.isFinite(time))throw new Error('Jo‘nash sanasi va vaqtini kiriting.');
 if(time<now-3600000||time>now+30*86400000)throw new Error('Jo‘nash vaqtini hozirdan keyingi 30 kun ichida belgilang.');
 return new Date(time).toISOString();
}
// Missing/reordered stops must be repaired explicitly, never silently discard cargo.
export function remapCargoLots(lots:CargoLot[],previous:Stop[],next:Stop[]):CargoLot[]{
 return lots.map(lot=>({...lot,pickup_stop:next.indexOf(previous[lot.pickup_stop]),dropoff_stop:next.indexOf(previous[lot.dropoff_stop])}));
}
export const draftLotSchema=cargoLotSchema.extend({
 title:z.string().max(120),pickup_stop:z.number().int().min(-1).max(11),dropoff_stop:z.number().int().min(-1).max(11),
 weight:z.number().min(0).max(100),volume:z.number().min(0).max(300),length:z.number().min(0).max(30)
});
export function restoreDraftFields<T extends Record<string,string|boolean>>(defaults:T,saved:unknown):T{
 const result={...defaults};
 if(!saved||typeof saved!=='object')return result;
 for(const key of Object.keys(defaults) as (keyof T)[]){
  const value=(saved as Record<keyof T,unknown>)[key];
  if(typeof value===typeof defaults[key]&&(typeof value!=='string'||value.length<=1500))result[key]=value as T[keyof T];
 }
 return result;
}
const labels:Record<string,string>={title:'E’lon nomi',weight:'Vazn',volume:'Hajm',length:'Uzunlik',price:'Narx',departure:'Jo‘nash vaqti',payment_term:'To‘lov muddati',temp_min:'Minimal harorat',temp_max:'Maksimal harorat',stops:'Bekatlar',route_guides:'Yo‘nalish nuqtalari',cargo_lots:'Yuk partiyalari',body:'Kuzov',vehicle:'Transport',plate:'Davlat raqami'};
export function listingError(error:unknown){
 if(error instanceof z.ZodError)return error.issues.map(issue=>{
  const field=String(issue.path[0]||'');
  const label=(labels[field]||field)+(typeof issue.path[1]==='number'?` (${issue.path[1]+1})`:'');
  const message=issue.code==='too_small'?'Qiymat kiritilmagan yoki juda kichik.':issue.code==='too_big'?'Ruxsat etilgan chegaradan oshgan.':issue.code==='invalid_type'?'Qiymatni to‘g‘ri kiriting.':issue.message;
  return (label?label+': ':'')+message;
 }).join(' ');
 return error instanceof Error?error.message:'Saqlash amalga oshmadi. Qayta urinib ko‘ring.';
}
