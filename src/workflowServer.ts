import type { NeonQueryFunction } from '@neondatabase/serverless';
import { z } from 'zod';
import { assetSchema, recordSchema } from './workflow.js';
import { listingLots, listingStops, type User, type Listing } from './domain.js';
import { photoSchema } from './dispatchServer.js';
type Sql=NeonQueryFunction<false,false>;
export async function workflowRequest(sql:Sql,action:string,method:string,url:URL,user:User,read:(limit?:number)=>Promise<unknown>,fail:(status:number,message:string)=>never){
 if(!['assets','questions','trip-records','vehicle-calendar'].includes(action))return undefined;
 if(method!=='GET'&&(!user.phone_verified||!user.onboarding_complete))fail(403,'Avval profilingizni tasdiqlang.');
 if(action==='assets'){
  if(method==='GET')return {items:await sql`SELECT id,kind,data FROM logistics_assets WHERE owner_id=${user.id} ORDER BY updated_at DESC LIMIT 100`};
  const raw=await read(),id=z.object({id:z.uuid()}).parse(raw).id;
  if(method==='DELETE'){await sql`DELETE FROM logistics_assets WHERE id=${id} AND owner_id=${user.id}`;return {ok:true};}
  if(method==='POST'){
   const b=assetSchema.parse(raw);
   if(b.kind==='template'){
    const owned=await sql`SELECT id FROM listings WHERE id=${b.data.listing_id} AND owner_id=${user.id}`;
    if(!owned.length)fail(404,'Shablon uchun o‘zingizning e’loningizni tanlang.');
   }
   if(b.kind==='partner'){
    const rows=await sql`SELECT 1 FROM bookings b JOIN listings c ON c.id=b.cargo_id JOIN listings t ON t.id=b.truck_id WHERE ${user.id} IN(c.owner_id,t.owner_id) AND ${b.data.user_id} IN(c.owner_id,t.owner_id) AND ${b.data.user_id}<>${user.id} AND b.status IN('accepted','loaded','delivered') LIMIT 1`;
    if(!rows.length)fail(403,'Faqat kelishuvdagi hamkorni saqlash mumkin.');
   }
   const rows=await sql`INSERT INTO logistics_assets(id,owner_id,kind,data) SELECT ${id},${user.id},${b.kind},${JSON.stringify(b.data)}::jsonb WHERE (SELECT count(*) FROM logistics_assets WHERE owner_id=${user.id})<100 ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data,updated_at=now() WHERE logistics_assets.owner_id=${user.id} AND logistics_assets.kind=EXCLUDED.kind RETURNING id`;
   if(!rows.length)fail(409,'Saqlash imkoni yo‘q. 100 ta yozuv chegarasini tekshiring.');
   return {ok:true};
  }
 }
 if(action==='questions'){
  if(method==='GET'){
   const listing=url.searchParams.get('listing');if(listing)z.uuid().parse(listing);
   return {items:await sql`SELECT q.*,l.title,l.owner_id,u.name asker_name FROM listing_questions q JOIN listings l ON l.id=q.listing_id JOIN users u ON u.id=q.asker_id WHERE ${user.id} IN(q.asker_id,l.owner_id) AND (${listing}::uuid IS NULL OR l.id=${listing}::uuid) ORDER BY q.updated_at DESC LIMIT 100`};
  }
  if(method==='POST'){
   const b=z.object({id:z.uuid(),listing_id:z.uuid(),question:z.string().trim().min(3).max(1000)}).parse(await read());
   const rows=await sql`INSERT INTO listing_questions(id,listing_id,asker_id,question) SELECT ${b.id},l.id,${user.id},${b.question} FROM listings l JOIN users u ON u.id=l.owner_id WHERE l.id=${b.listing_id} AND l.owner_id<>${user.id} AND NOT u.suspended AND l.status='active' AND l.expires_at>now() ON CONFLICT(id) DO UPDATE SET id=EXCLUDED.id WHERE listing_questions.asker_id=${user.id} AND listing_questions.listing_id=${b.listing_id} RETURNING id`;
   if(!rows.length)fail(409,'E’lon faol emas yoki savol yuborish mumkin emas.');return {ok:true};
  }
  if(method==='PATCH'){
   const b=z.object({id:z.uuid(),answer:z.string().trim().min(1).max(1000)}).parse(await read());
   const rows=await sql`UPDATE listing_questions q SET answer=${b.answer},updated_at=now() FROM listings l WHERE q.id=${b.id} AND l.id=q.listing_id AND l.owner_id=${user.id} RETURNING q.id`;
   if(!rows.length)fail(404,'Savol topilmadi.');return {ok:true};
  }
 }
 if(action==='trip-records'){
  const raw=method==='GET'?null:await read(370000);
  const id=z.uuid().parse(method==='GET'?url.searchParams.get('id'):z.object({booking_id:z.uuid()}).parse(raw).booking_id);
  const rows=await sql`SELECT c.*,b.status booking_status,b.quote,t.owner_id truck_owner FROM bookings b JOIN listings c ON c.id=b.cargo_id JOIN listings t ON t.id=b.truck_id WHERE b.id=${id} AND ${user.id} IN(c.owner_id,t.owner_id)`;
  if(!rows.length)fail(404,'Reys topilmadi.');
  if(!['accepted','loaded','delivered'].includes(String(rows[0].booking_status)))fail(403,'Tafsilotlar kelishuvdan keyin ochiladi.');
  if(method==='GET')return {stops:listingStops(rows[0] as unknown as Listing),lots:listingLots(rows[0] as unknown as Listing),items:await sql`SELECT id,booking_id,actor_id,kind,data-'photo' data,created_at,resolution,resolved_at FROM trip_records WHERE booking_id=${id} ORDER BY created_at,id LIMIT 500`};
  if(method==='POST'){
   const event=z.object({id:z.uuid()}).parse(raw).id,b=recordSchema.parse(raw);
   if(b.kind==='document')photoSchema.parse(b.data.photo);
   await sql`SELECT add_logistics_record(${event},${id},${user.id},${b.kind},${JSON.stringify(b.data)}::jsonb)`;return {ok:true};
  }
 }
 if(action==='vehicle-calendar'&&method==='GET')return {items:await sql`SELECT DISTINCT t.id,t.title,t.plate,t.departure,coalesce((t.handling->>'drop_until')::timestamptz,t.departure+interval '48 hours') until,t.origin,t.destination FROM listings t JOIN bookings b ON b.truck_id=t.id WHERE t.owner_id=${user.id} AND b.status IN('accepted','loaded') ORDER BY t.departure`};
 return undefined;
}
