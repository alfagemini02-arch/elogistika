import type { NeonQueryFunction } from '@neondatabase/serverless';
import { createHmac, randomInt } from 'node:crypto';
import { z } from 'zod';
import { handlingSchema, preferencesSchema, quoteSchema, tripUpdateKinds, type QuoteInput, type User } from './domain.js';

type Sql=NeonQueryFunction<false,false>;
type Fail=(status:number,message:string)=>never;
type Sender=(chatId:number,text:string,markup?:unknown)=>Promise<unknown>;
const fields=z.enum(Object.keys(tripUpdateKinds) as [keyof typeof tripUpdateKinds,...(keyof typeof tripUpdateKinds)[]]);
export const photoSchema=z.string().max(355000).refine(value=>{
 const match=/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
 if(!match)return false;
 const bytes=Buffer.from(match[2],'base64');
 if(bytes.length<12||bytes.length>256*1024)return false;
 if(match[1]==='jpeg')return bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
 if(match[1]==='png')return bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
 return bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
},'JPEG, PNG yoki WebP rasm yuboring. Hajmi 256 KB gacha bo‘lsin.');

export function validateTripQuote(quote:QuoteInput,fail:Fail){
 const start=Date.parse(quote.pickup_from),until=Date.parse(quote.pickup_until);
 const now=Date.now();
 if(start<now-3600000||until<=now||until>now+30*86400000||until-start>7*86400000)
  fail(400,'Ortish oralig‘i keyingi 30 kun ichida va 7 kundan qisqa bo‘lsin.');
 return quote;
}

const notificationText:Record<string,string>={
 question:'E’lon bo‘yicha yangi savol yoki javob bor.',offer:'Yangi narxli taklif keldi.',counter:'Qarshi taklif keldi.',accepted:'Taklif qabul qilindi.',
 loaded:'Yuk ortildi.',delivered:'Yukni qabul qilish tasdiqlandi.',cancelled:'Reys yoki taklif bekor qilindi.',
 amendment:'Reys shartlarini o‘zgartirish taklifi keldi.',amendment_approved:'Yangi reys shartlari tasdiqlandi.',
 amendment_declined:'Yangi shartlar rad etildi.',search_match:'Saqlangan qidiruvingizga mos yangi e’lon bor.',
 ...tripUpdateKinds,message:'Reys bo‘yicha yangi xabar bor.'
};

export async function flushDispatch(sql:Sql,send:Sender,target:{booking?:string;listing?:string}={},take=50){
 const app=process.env.APP_URL;
 if(!process.env.TELEGRAM_BOT_TOKEN||!app?.startsWith('https://'))return 0;
 try{
  const rows=await sql`
   WITH picked AS (
    SELECT n.id FROM trip_notifications n
    WHERE n.finished_at IS NULL AND n.attempts<5 AND n.ready_at<=now()
     AND (${target.booking??null}::uuid IS NULL OR n.booking_id=${target.booking??null}::uuid)
     AND (${target.listing??null}::uuid IS NULL OR n.listing_id=${target.listing??null}::uuid)
    ORDER BY (n.booking_id IS NOT NULL) DESC,n.ready_at,n.id LIMIT ${take} FOR UPDATE SKIP LOCKED
   ), claimed AS (
    UPDATE trip_notifications n SET attempts=n.attempts+1,ready_at=now()+interval '2 minutes'
    FROM picked p WHERE n.id=p.id RETURNING n.*
   )
   SELECT n.*,u.telegram_id,u.suspended,COALESCE(p.notify_trips,true) notify_trips,p.route_alert,
    CASE WHEN n.listing_id IS NULL OR n.kind='question' THEN true ELSE l.status='active' AND l.expires_at>now()
     AND owner.suspended=false AND p.route_alert->>'kind'=l.kind
     AND logistics_place_matches(l.origin,l.pickup,coalesce(p.route_alert->>'from',''))
     AND logistics_place_matches(l.destination,l.dropoff,coalesce(p.route_alert->>'to',''))
    END AS relevant
   FROM claimed n JOIN users u ON u.id=n.recipient_id LEFT JOIN logistics_preferences p ON p.user_id=u.id
   LEFT JOIN listings l ON l.id=n.listing_id LEFT JOIN users owner ON owner.id=l.owner_id`;
  await Promise.all(rows.map(async n=>{
   try{
    if(n.telegram_id&&!n.suspended&&n.relevant&&(n.booking_id||n.kind==='question'?n.notify_trips:!!n.route_alert)){
     const link=new URL('/',app);
     link.searchParams.set(n.booking_id?'booking':'listing',String(n.booking_id||n.listing_id));
     await send(Number(n.telegram_id),notificationText[n.kind]||'Reys yangilandi.',{
      inline_keyboard:[[{text:n.booking_id?'Reysni ochish':'E’lonni ochish',web_app:{url:link.toString()}}]]
     });
    }
    await sql`UPDATE trip_notifications SET finished_at=now() WHERE id=${n.id}`;
   }catch{
    // Claim expiry lets a scheduled invocation retry a temporary failure.
   }
  }));
  return rows.length;
 }catch{
  console.warn('Dispatch notification delivery postponed');
  return 0;
 }
}

export async function dispatchRequest(
 sql:Sql,action:string,method:string,url:URL,user:User,
 read:(limit?:number)=>Promise<unknown>,send:Sender,fail:Fail
):Promise<object|undefined>{
 if(action==='preferences'&&method==='GET'){
  const rows=await sql`SELECT vehicle,route_alert,notify_trips FROM logistics_preferences WHERE user_id=${user.id}`;
  return {preferences:rows[0]??{vehicle:null,route_alert:null,notify_trips:true}};
 }
 if(action==='preferences'&&method==='PATCH'){
  const body=preferencesSchema.parse(await read());
  if(body.route_alert&&!user.telegram_id)fail(400,'Mos e’lon xabarlari uchun Telegram botini profilingizga ulang.');
  const rows=await sql`
   INSERT INTO logistics_preferences(user_id,vehicle,route_alert,notify_trips)
   VALUES(${user.id},${JSON.stringify(body.vehicle??null)}::jsonb,${JSON.stringify(body.route_alert??null)}::jsonb,${body.notify_trips??true})
   ON CONFLICT(user_id) DO UPDATE SET
    vehicle=CASE WHEN ${body.vehicle!==undefined} THEN EXCLUDED.vehicle ELSE logistics_preferences.vehicle END,
    route_alert=CASE WHEN ${body.route_alert!==undefined} THEN EXCLUDED.route_alert ELSE logistics_preferences.route_alert END,
    notify_trips=CASE WHEN ${body.notify_trips!==undefined} THEN EXCLUDED.notify_trips ELSE logistics_preferences.notify_trips END
   RETURNING vehicle,route_alert,notify_trips`;
  return {preferences:rows[0]};
 }
 if(action==='booking-terms'&&method==='PATCH'){
  const body=z.object({id:z.uuid(),revision:z.number().int().min(0),mode:z.enum(['propose','approve','decline']),terms:quoteSchema.optional()}).parse(await read());
  const terms=body.terms?validateTripQuote(body.terms,fail):null;
  await sql`SELECT update_dispatch_terms(${body.id},${user.id},${body.revision},${body.mode},${terms?JSON.stringify(terms):null}::jsonb)`;
  await flushDispatch(sql,send,{booking:body.id});
  return {ok:true};
 }
 if(action==='trip-update'&&method==='POST'){
  const body=z.object({id:z.uuid(),event_id:z.uuid(),kind:fields,note:z.string().trim().max(700).default(''),photo:photoSchema.optional()}).parse(await read(360000));
  if((['message','partial','damaged','recipient_absent'].includes(body.kind)&&!body.note&&!body.photo)||body.kind==='late'&&!body.note)
   fail(400,'Bu amal uchun qisqa izoh yozing.');
  if(body.photo&&!['handed_over','partial','damaged','recipient_absent'].includes(body.kind))fail(400,'Rasm faqat topshirish yoki muammo qaydiga qo‘shiladi.');
  await sql`SELECT add_dispatch_update(${body.event_id},${body.id},${user.id},${body.kind},${body.note},${body.photo??null})`;
  await flushDispatch(sql,send,{booking:body.id});
  return {ok:true};
 }
 if(action==='trip-card'&&method==='GET'){
  const id=z.uuid().parse(url.searchParams.get('id'));
  const rows=await sql`
   SELECT b.status,c.pickup,c.dropoff,u.id partner_id,
    CASE WHEN b.status IN ('accepted','loaded','delivered') THEN c.private_handling ELSE '{}'::jsonb END private_handling,
    u.name partner_name,CASE WHEN b.status IN ('accepted','loaded','delivered') THEN u.phone ELSE '' END partner_phone,
    u.phone_verified_at IS NOT NULL partner_phone_verified,u.verified partner_verified,
    CASE WHEN b.status IN ('accepted','loaded') AND owner.tracking_trip=t.id THEN t.gps_at END gps_at,
    (SELECT count(*) FROM bookings p JOIN listings pc ON pc.id=p.cargo_id JOIN listings pt ON pt.id=p.truck_id
     WHERE p.status='delivered' AND u.id IN(pc.owner_id,pt.owner_id)) partner_completed
   FROM bookings b JOIN listings c ON c.id=b.cargo_id JOIN listings t ON t.id=b.truck_id
   JOIN users owner ON owner.id=t.owner_id
   JOIN users u ON u.id=CASE WHEN c.owner_id=${user.id} THEN t.owner_id ELSE c.owner_id END
   WHERE b.id=${id} AND ${user.id} IN(c.owner_id,t.owner_id)`;
  if(!rows.length)fail(404,'Reys topilmadi.');
  const updates=await sql`
   SELECT id,actor_id,kind,note,photo IS NOT NULL photo_attached,created_at
   FROM trip_updates WHERE booking_id=${id} ORDER BY created_at DESC,id DESC LIMIT 80`;
  return {card:{...rows[0],partner_completed:Number(rows[0].partner_completed),updates}};
 }
 if(action==='trip-photo'&&method==='GET'){
  const id=z.uuid().parse(url.searchParams.get('id'));
  const rows=await sql`SELECT x.photo FROM trip_updates x JOIN bookings b ON b.id=x.booking_id
   JOIN listings c ON c.id=b.cargo_id JOIN listings t ON t.id=b.truck_id
   WHERE x.id=${id} AND x.photo IS NOT NULL AND ${user.id} IN(c.owner_id,t.owner_id)`;
  if(!rows.length)fail(404,'Rasm topilmadi.');
  return {photo:rows[0].photo};
 }
 if(action==='trip-handover'&&method==='POST'){
  const body=z.discriminatedUnion('mode',[
   z.object({id:z.uuid(),mode:z.literal('issue')}),
   z.object({id:z.uuid(),mode:z.literal('verify'),code:z.string().regex(/^\d{6}$/),event_id:z.uuid()})
  ]).parse(await read());
  const secret=process.env.TELEGRAM_WEBHOOK_SECRET||process.env.CRON_SECRET;
  if(!secret)fail(503,'Tasdiq kodi sozlanmagan. Yuk egasi reys ekranidan tasdiqlashi mumkin.');
  const hash=(code:string)=>createHmac('sha256',secret!).update('dispatch:'+body.id+':'+code).digest('hex');
  if(body.mode==='issue'){
   const code=String(randomInt(100000,1000000));
   const rows=await sql`
    WITH trip AS (
     SELECT b.id FROM bookings b JOIN listings c ON c.id=b.cargo_id
     WHERE b.id=${body.id} AND c.owner_id=${user.id} AND b.status='loaded' FOR UPDATE OF b
    )
    INSERT INTO trip_handover_codes(booking_id,code_hash) SELECT id,${hash(code)} FROM trip
    ON CONFLICT(booking_id) DO UPDATE SET code_hash=EXCLUDED.code_hash,expires_at=now()+interval '30 minutes',
     attempts=0,used_event=NULL RETURNING expires_at`;
   if(!rows.length)fail(409,'Kod faqat yo‘ldagi yukning egasiga beriladi.');
   return {code,expiresAt:rows[0].expires_at};
  }
  const rows=await sql`SELECT finish_dispatch_handover(${body.id},${user.id},${body.event_id},${hash(body.code)}) ok`;
  if(!rows[0]?.ok)fail(400,'Kod noto‘g‘ri, muddati tugagan yoki urinishlar sarflangan.');
  await flushDispatch(sql,send,{booking:body.id});
  return {ok:true};
 }
 if(action==='listing-edit'&&method==='PATCH'){
  const body=z.object({id:z.uuid(),price:z.number().int().min(0).max(1_000_000_000),
   departure:z.iso.datetime({offset:true}),pickup_until:z.iso.datetime({offset:true}).nullable(),
   description:z.string().trim().max(1500)}).parse(await read());
  const when=Date.parse(body.departure);
  if(when<Date.now()-3600000||when>Date.now()+30*86400000||body.pickup_until&&Date.parse(body.pickup_until)<when)
   fail(400,'Jo‘nash va ortish vaqtlarini tekshiring.');
  handlingSchema.parse({pickup_until:body.pickup_until??undefined});
  const rows=await sql`SELECT edit_dispatch_listing(${body.id},${user.id},${body.price},${body.departure},${body.pickup_until},${body.description}) ok`;
  if(!rows[0]?.ok)fail(409,'E’lon faol emas yoki unga kelishuv tuzilgan. Reys kartasidan yangi shart taklif qiling.');
  return {ok:true};
 }
 return undefined;
}
