import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash, createHmac, randomBytes, randomInt, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { neon } from '@neondatabase/serverless';
import { z } from 'zod';

import { roadRoute, type RoadRoute } from '../src/roadRoute.js';
import { listingSchema, pointSchema, profileSchema, matchCargo, listingStops, listingRoutePoints, listingLots, handlingSchema, privateHandlingSchema, quoteSchema, cities, drawnRoute, bodies, mapLocationLabel, type Point, type User, type Listing } from '../src/domain.js';
import { listingPriceLabel, parseListingText, type ListingCurrency } from '../src/listingText.js';
import { demoListings } from '../src/demo.js';
import { workflowRequest } from '../src/workflowServer.js';
import { photoSchema, dispatchRequest, flushDispatch, validateTripQuote } from '../src/dispatchServer.js';
import { verifyOwnSharedContact } from '../server/telegramContact.js';
type AdminActor={id:string;username:string;name:string;super_admin:boolean};
const phoneSchema=z.string().trim().regex(/^\+998\d{9}$/,'Telefon +998901234567 shaklida bo‘lsin.');
const passwordSchema=z.string().min(8).max(128);
const strongPasswordSchema=passwordSchema.regex(/[A-Za-z]/,'Parolda kamida bitta harf bo‘lsin.').regex(/[0-9]/,'Parolda kamida bitta raqam bo‘lsin.');
const adminUsernameSchema=z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,40}$/,'Admin login 3–40 ta lotin harfi, raqam yoki . _ - belgisidan iborat bo‘lsin.');
const nameSchema=z.string().trim().min(2).max(80);
const verificationCodeSchema=z.string().regex(/^\d{6}$/);
const loginSchema=z.string().trim().min(3).max(40);
// Temporary QA account. The explicit environment flag is the gate. Keep it
// disabled in production after testing so the four-digit credential cannot be
// used as a real account.
const testLoginEnabled=()=>process.env.ENABLE_TEST_LOGIN==='true';
const TEST_LOGIN='user',TEST_PASSWORD='1111',TEST_PHONE='+998000000001';
const scrypt=promisify(scryptCallback);
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
async function hashPassword(password:string){const salt=randomBytes(16).toString('hex'),hash=await scrypt(password,salt,64) as Buffer;return `${salt}:${hash.toString('hex')}`;}
async function verifyPassword(password:string,stored:string){const [salt,hash]=stored.split(':');if(!salt||!hash)return false;const actual=await scrypt(password,salt,64) as Buffer,expected=Buffer.from(hash,'hex');return actual.length===expected.length&&timingSafeEqual(actual,expected);}
function newSession(){const token=randomBytes(32).toString('base64url');return {token,hash:digest(token)};}
function validateTelegram(raw:string,token:string,now=Date.now()){const params=new URLSearchParams(raw),hash=params.get('hash');if(!hash||!/^\w{64}$/.test(hash))throw new Error('Telegram imzosi noto‘g‘ri.');if(new Set(params.keys()).size!==[...params.keys()].length)throw new Error('Telegram maydonlari takrorlangan.');params.delete('hash');const auth=Number(params.get('auth_date'));if(!Number.isFinite(auth)||now/1000-auth>3600||auth>now/1000+30)throw new Error('Telegram sessiyasi eskirgan. Ilovani qayta oching.');const check=[...params].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([key,value])=>`${key}=${value}`).join('\n'),secret=createHmac('sha256','WebAppData').update(token).digest(),actual=createHmac('sha256',secret).update(check).digest(),expected=Buffer.from(hash,'hex');if(expected.length!==actual.length||!timingSafeEqual(expected,actual))throw new Error('Telegram imzosi noto‘g‘ri.');const user=JSON.parse(params.get('user')||'{}');if(!Number.isSafeInteger(user.id)||user.id<=0||typeof user.first_name!=='string')throw new Error('Telegram profili noto‘g‘ri.');return user as {id:number;first_name:string;last_name?:string;username?:string};}

class HttpError extends Error { constructor(public status:number,message:string,public code?:string){super(message);} }
const fail=(status:number,message:string,code?:string):never=>{throw new HttpError(status,message,code);};
const database=()=>process.env.DATABASE_URL?neon(process.env.DATABASE_URL):fail(503,'Neon bazasi hali ulanmagan. README bo‘yicha DATABASE_URL ni sozlang.');
type DB=ReturnType<typeof database>;
const uid=(v:unknown)=>z.uuid().parse(v);
const numberFields=['weight','volume','length','free_weight','free_volume','free_length','price','distance_km','rating'];
function listing(row:Record<string,unknown>):Listing {
 const copy={...row};
 if(Array.isArray(copy.stops))copy.stops=copy.stops.map((stop:any)=>({label:stop.label,point:stop.point,note:'',confirmed:stop.confirmed}));
  delete copy.pickup_geom;delete copy.dropoff_geom;delete copy.route_geom;delete copy.private_handling;
 for(const key of numberFields)if(copy[key]!=null)copy[key]=Number(copy[key]);
 return copy as unknown as Listing;
}
const ownListing=(row:Record<string,unknown>)=>({...listing(row),stops:row.stops as Listing['stops'],private_handling:privateHandlingSchema.safeParse(row.private_handling).data});
function publicUser(u:Record<string,unknown>):User {return {id:String(u.id),name:String(u.name),phone:String(u.phone||''),phone_verified:!!u.phone_verified_at,onboarding_complete:!!u.onboarding_complete,has_password:!!u.password_hash,role:u.role as User['role'],verified:!!u.verified,admin:!!u.admin,telegram_id:u.telegram_id?String(u.telegram_id):undefined,telegram_username:u.telegram_username?String(u.telegram_username):undefined,tracking_trip:u.tracking_trip as string|null};}
async function actor(req:IncomingMessage,sql:DB){const token=req.headers.authorization?.replace(/^Bearer /,'');if(!token||token.length>200)fail(401,'Davom etish uchun hisobingizga kiring.');const rows=await sql`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=${digest(token!)} AND s.expires_at>now() AND NOT u.suspended`;if(!rows.length)fail(401,'Sessiya tugagan. Qaytadan kiring.');if(rows[0].phone===TEST_PHONE&&!testLoginEnabled())fail(401,'Sinov hisobi o‘chirilgan. Oddiy hisob bilan kiring.');return publicUser(rows[0]);}
async function adminActor(req:IncomingMessage,sql:DB){const raw=req.headers['x-admin-token'],token=Array.isArray(raw)?raw[0]:raw;if(!token||token.length>200)fail(401,'Admin sessiyasiga kiring.');const rows=await sql`SELECT a.* FROM admin_sessions s JOIN admin_accounts a ON a.id=s.admin_id WHERE s.token_hash=${digest(token!)} AND s.expires_at>now() AND NOT a.disabled`;if(!rows.length)fail(401,'Admin sessiyasi tugagan. Qaytadan kiring.');return {id:String(rows[0].id),username:String(rows[0].username),name:String(rows[0].name),super_admin:!!rows[0].super_admin} satisfies AdminActor;}
function adminAudit(sql:DB,admin:AdminActor,action:string,targetType:string,targetId?:string,details:Record<string,unknown>={}){return sql`INSERT INTO admin_audit(admin_id,action,target_type,target_id,details) VALUES(${admin.id},${action},${targetType},${targetId||null},${JSON.stringify(details)}::jsonb)`;}
function safeEqualText(a:string,b:string){const ah=Buffer.from(digest(a),'hex'),bh=Buffer.from(digest(b),'hex');return timingSafeEqual(ah,bh);}
async function limit(sql:DB,key:string,max=60,seconds=60){const rows=await sql`INSERT INTO rate_limits(key,hits,reset_at) VALUES(${key},1,now()+${seconds}*interval '1 second') ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN rate_limits.reset_at<now() THEN 1 ELSE rate_limits.hits+1 END, reset_at=CASE WHEN rate_limits.reset_at<now() THEN now()+${seconds}*interval '1 second' ELSE rate_limits.reset_at END RETURNING hits`;if(rows[0].hits>max)fail(429,'Juda ko‘p urinish. Birozdan so‘ng qayta urinib ko‘ring.');}
async function readBody(req:IncomingMessage & {body?:unknown},maxBytes=32768) {if(req.body!==undefined){const raw=typeof req.body==='string'?req.body:JSON.stringify(req.body);if(Buffer.byteLength(raw)>maxBytes)fail(413,'So‘rov hajmi juda katta.');return typeof req.body==='string'?JSON.parse(raw):req.body;}let size=0;const parts:Buffer[]=[];for await(const chunk of req){const b=Buffer.from(chunk);size+=b.length;if(size>maxBytes)fail(413,'So‘rov hajmi juda katta.');parts.push(b);}return JSON.parse(Buffer.concat(parts).toString()||'{}');}
async function session(sql:DB,user:Record<string,unknown>){if(user.suspended)fail(403,'Hisob vaqtincha cheklangan.');const s=newSession();await sql`INSERT INTO sessions(token_hash,user_id) VALUES(${s.hash},${user.id})`;return {user:publicUser(user),token:s.token};}
async function telegramCall<T=any>(method:string,payload:Record<string,unknown>){const token=process.env.TELEGRAM_BOT_TOKEN;if(!token)fail(503,'Telegram bot tokeni sozlanmagan.');const res=await fetch(`https://api.telegram.org/bot${token}/${method}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(7000)});const result=await res.json().catch(()=>({ok:false,description:`HTTP ${res.status}`}));if(!res.ok||!result.ok)throw new Error(`Telegram ${method}: ${result.description||res.statusText}`);return result.result as T;}
type TelegramSentMessage={message_id:number;message_thread_id?:number};
const telegramSend=(chatId:number,text:string,markup?:unknown)=>telegramCall<TelegramSentMessage>('sendMessage',{chat_id:chatId,text,reply_markup:markup});
type TelegramDestination={kind:'channel'|'group';chat_id:string;title:string;username?:string|null;enabled:boolean;is_forum:boolean;settings?:Record<string,unknown>};
const telegramHtml=(value:unknown)=>String(value??'').replace(/[&<>]/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[char]!));
const telegramOwnerLink=(username:unknown,telegramId:unknown,message='')=>username?`https://t.me/${String(username).replace(/^@/,'')}${message?`?text=${encodeURIComponent(message)}`:''}`:telegramId?`tg://user?id=${String(telegramId)}`:'';
const telegramBotUsername=()=>String(process.env.TELEGRAM_BOT_USERNAME||process.env.VITE_TELEGRAM_BOT_USERNAME||'').replace(/^@/,'');
const telegramContactLink=(listingId:unknown)=>telegramBotUsername()?`https://t.me/${telegramBotUsername()}?start=contact_${String(listingId)}`:'';
const telegramMapLink=(point:unknown)=>{const value=point as [number,number]|undefined;return Array.isArray(value)&&value.length===2?`https://yandex.uz/maps/?pt=${value[0]},${value[1]}&z=14&l=map`:'';};
function telegramListingText(row:Record<string,unknown>,closed=false){
 const isCargo=row.kind==='cargo',dateText=new Intl.DateTimeFormat('uz-UZ',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Tashkent'}).format(new Date(String(row.departure))),detailsText=String(row.description||'').trim(),count=Number(row.vehicle_count||1);
 const lines=[isCargo?'📦 <b>YANGI YUK</b>':'🚛 <b>BO\'SH TRANSPORT</b>','',`<b>${telegramHtml(row.origin)} ➜ ${telegramHtml(row.destination)}</b>`,`📦 ${telegramHtml(row.title)} · ${Number(row.weight)} t`,`🚛 ${count>1?count+' ta ':''}${telegramHtml((bodies as Record<string,string>)[String(row.body)]||row.body)}${isCargo?' kerak':''}`,`💰 ${telegramHtml(listingPriceLabel(row as {price?:number;price_currency?:string;price_label?:string}))}`,row.payment_term?`💳 ${telegramHtml(row.payment_term)}`:'',`📅 ${telegramHtml(dateText)}`,detailsText?`📌 ${telegramHtml(detailsText)}`:'',`👤 ${telegramHtml(row.owner_name)}${row.verified?' · tasdiqlangan':''}`,closed?'<b>E\'LON YOPILDI</b>':''].filter(Boolean);
 return lines.join('\n');
 /* legacy formatter retained below for old snapshots */
 const cargo=row.kind==='cargo',price=Number(row.price||0),date=new Intl.DateTimeFormat('uz-UZ',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Tashkent'}).format(new Date(String(row.departure)));
 const details=cargo?`${Number(row.weight)} t · ${Number(row.volume)} m³`:`${Number(row.weight)} t gacha · ${Number(row.volume)} m³`;
 return `${cargo?'📦 <b>YANGI YUK</b>':'🚚 <b>BO‘SH TRANSPORT</b>'}\n\n<b>${telegramHtml(row.title)}</b>\n📍 ${telegramHtml(row.origin)}\n🏁 ${telegramHtml(row.destination)}\n\n⚖️ ${telegramHtml(details)}\n🗓 ${telegramHtml(date)}\n💳 ${price?`${new Intl.NumberFormat('uz-UZ').format(price)} so‘m`:'Kelishiladi'}\n👤 ${telegramHtml(row.owner_name)}${row.verified?' · ✅ tasdiqlangan':''}${closed?'\n\n⛔️ <b>E’LON YOPILDI</b>':''}`;
}
function telegramListingButtons(row:Record<string,unknown>,destination:TelegramDestination={kind:'channel',chat_id:'',title:'',enabled:false,is_forum:false},closed=false){
 const listingUrl=String(process.env.APP_URL||'').replace(/\/$/,'')+`/?listing=${row.id}`,contactUrl=telegramContactLink(row.id)||telegramOwnerLink(row.telegram_username,row.telegram_id),originUrl=telegramMapLink(row.pickup),destinationUrl=telegramMapLink(row.dropoff);
 const mapButtons=[...(originUrl?[{text:'Qayerdan',url:originUrl}]:[]),...(destinationUrl?[{text:'Qayerga',url:destinationUrl}]:[])],actionButtons=[...(!closed&&contactUrl?[{text:'Bog’lanish',url:contactUrl}]:[]),{text:'E’lonni ochish',url:listingUrl}],closeButtons=!closed&&destination?.kind==='group'&&destination.settings?.auto_close!==false?[{text:'E’lonni yopish',callback_data:`listing_close:${row.id}`}]:[];
 return {inline_keyboard:[mapButtons,actionButtons,closeButtons].filter(buttons=>buttons.length)};
 /* legacy buttons retained below for old snapshots */
 const appUrl=String(process.env.APP_URL||'').replace(/\/$/,'')+`/?listing=${row.id}`;
 const owner=telegramOwnerLink(row.telegram_username,row.telegram_id),from=telegramMapLink(row.pickup),to=telegramMapLink(row.dropoff);
 const first=[...(from?[{text:'📍 Qayerdan',url:from}]:[]),...(to?[{text:'🏁 Qayerga',url:to}]:[])];
 const second=[...(!closed&&owner?[{text:'💬 Bog‘lanish',url:owner}]:[]),{text:'📲 E’lonni ochish',url:appUrl}];
 const close=!closed&&destination?.kind==='group'&&destination.settings?.auto_close!==false?[{text:'✅ E’lonni yopish',callback_data:`listing_close:${row.id}`}]:[];
 return {inline_keyboard:[first,second,close].filter(row=>row.length)};
}
async function telegramListingRow(sql:DB,id:string){const rows=await sql`SELECT l.*,u.name owner_name,u.telegram_id,u.telegram_username,u.verified FROM listings l JOIN users u ON u.id=l.owner_id WHERE l.id=${id}`;return rows[0] as Record<string,unknown>|undefined;}
async function publishTelegramListing(sql:DB,id:string){
 const row=await telegramListingRow(sql,id);if(!row||row.status!=='active')return;
 const destinations=await sql`SELECT kind,chat_id::text,title,username,enabled,is_forum,settings FROM telegram_destinations WHERE enabled ORDER BY kind` as unknown as TelegramDestination[];
 await Promise.all(destinations.map(async destination=>{
  try{
   let threadId:number|undefined;
   if(destination.kind==='group'&&destination.is_forum&&destination.settings?.topics!==false){try{const topic=await telegramCall<{message_thread_id:number}>('createForumTopic',{chat_id:destination.chat_id,name:String(row.title).slice(0,90)});threadId=topic.message_thread_id;}catch(error){console.warn('Telegram forum topic creation failed; posting to the main group instead',{listing:id,error});}}
   const sent=await telegramCall<TelegramSentMessage>('sendMessage',{chat_id:destination.chat_id,...(threadId?{message_thread_id:threadId}:{}),text:telegramListingText(row),parse_mode:'HTML',link_preview_options:{is_disabled:true},reply_markup:telegramListingButtons(row,destination)});
   await sql`INSERT INTO telegram_listing_posts(listing_id,destination_kind,chat_id,message_id,thread_id,state) VALUES(${id},${destination.kind},${destination.chat_id},${sent.message_id},${threadId||null},'active') ON CONFLICT(listing_id,destination_kind) DO UPDATE SET chat_id=EXCLUDED.chat_id,message_id=EXCLUDED.message_id,thread_id=EXCLUDED.thread_id,state='active',updated_at=now()`;
   await sql`UPDATE telegram_destinations SET last_error=NULL,last_posted_at=now(),updated_at=now() WHERE kind=${destination.kind}`;
  }catch(error){await sql`UPDATE telegram_destinations SET last_error=${String(error instanceof Error?error.message:error).slice(0,500)},updated_at=now() WHERE kind=${destination.kind}`;console.error('Telegram listing publish failed',{listing:id,destination:destination.kind,error});}
 }));
}
async function closeTelegramListingPosts(sql:DB,id:string){
 const row=await telegramListingRow(sql,id);if(!row)return;
 const posts=await sql`SELECT p.destination_kind kind,p.chat_id::text,p.message_id,p.thread_id,d.title,d.username,d.enabled,d.is_forum,d.settings FROM telegram_listing_posts p JOIN telegram_destinations d ON d.kind=p.destination_kind WHERE p.listing_id=${id} AND p.state='active'` as unknown as (TelegramDestination&{message_id:number;thread_id?:number|null})[];
 for(const post of posts){try{await telegramCall('editMessageText',{chat_id:post.chat_id,message_id:post.message_id,text:telegramListingText(row,true),parse_mode:'HTML',link_preview_options:{is_disabled:true},reply_markup:telegramListingButtons(row,post,true)});if(post.kind==='group'&&post.is_forum&&post.thread_id&&post.settings?.auto_close!==false)await telegramCall('closeForumTopic',{chat_id:post.chat_id,message_thread_id:post.thread_id});}catch(error){console.error('Telegram listing close sync failed',{listing:id,destination:post.kind,error});}}
 await sql`UPDATE telegram_listing_posts SET state='closed',updated_at=now() WHERE listing_id=${id}`;
}
async function refreshTelegramListingPosts(sql:DB,id:string){
 const row=await telegramListingRow(sql,id);if(!row)return;
 const posts=await sql`SELECT p.destination_kind kind,p.chat_id::text,p.message_id,p.thread_id,d.title,d.username,d.enabled,d.is_forum,d.settings FROM telegram_listing_posts p JOIN telegram_destinations d ON d.kind=p.destination_kind WHERE p.listing_id=${id} AND p.state='active'` as unknown as (TelegramDestination&{message_id:number;thread_id?:number|null})[];
 for(const post of posts){try{await telegramCall('editMessageText',{chat_id:post.chat_id,message_id:post.message_id,text:telegramListingText(row),parse_mode:'HTML',link_preview_options:{is_disabled:true},reply_markup:telegramListingButtons(row,post)});}catch(error){console.error('Telegram listing refresh failed',{listing:id,destination:post.kind,error});}}
}
const contactKeyboard={keyboard:[[{text:'📱 Telefon raqamimni yuborish',request_contact:true}]],resize_keyboard:true,one_time_keyboard:true,input_field_placeholder:'Telefon raqamingizni tasdiqlang'};
const removeKeyboard={remove_keyboard:true};
const roleKeyboard={inline_keyboard:[[{text:'🚚 Haydovchi',callback_data:'role_driver'},{text:'📦 Yuk egasi',callback_data:'role_shipper'}],[{text:'🧭 Dispetcher',callback_data:'role_dispatcher'}]]};
function botMenuMarkup(){const appUrl=process.env.APP_URL!;return {inline_keyboard:[[{text:'🚀 E-Logistikani ochish',web_app:{url:appUrl}}],[{text:'👤 Profilim',callback_data:'profile'},{text:'📦 E’lonlarim',callback_data:'listings'}],[{text:'📍 GPS yordam',callback_data:'gps'},{text:'❓ Yordam',callback_data:'help'}]]};}
let telegramSetup:Promise<{bot:string;webhook:string}>|null=null;
async function configureTelegramBot(){
 if(telegramSetup)return telegramSetup;
 telegramSetup=(async()=>{
  const token=String(process.env.TELEGRAM_BOT_TOKEN||''),secret=String(process.env.TELEGRAM_WEBHOOK_SECRET||''),appUrl=String(process.env.APP_URL||''),username=(process.env.TELEGRAM_BOT_USERNAME||process.env.VITE_TELEGRAM_BOT_USERNAME||'').replace(/^@/,'');
  if(!token||!username||!/^[A-Za-z0-9_-]{32,256}$/.test(secret)||!appUrl.startsWith('https://'))fail(503,'Bot tokeni, username, HTTPS APP_URL yoki 32+ belgili webhook secret sozlanmagan.');
  const root=appUrl.replace(/\/$/,'');
  await telegramCall('setWebhook',{url:root+'/api?action=telegram-webhook',secret_token:secret,allowed_updates:['message','edited_message','callback_query'],drop_pending_updates:false});
  await Promise.all([
   telegramCall('setChatMenuButton',{menu_button:{type:'web_app',text:'E-Logistika',web_app:{url:root}}}),
   telegramCall('setMyCommands',{scope:{type:'all_private_chats'},commands:[{command:'start',description:'Ro‘yxatdan o‘tish va bosh menyu'},{command:'app',description:'E-Logistika Mini App’ni ochish'},{command:'profile',description:'Profilim'},{command:'listings',description:'E’lonlarim'},{command:'help',description:'Yordam'}]}),
   telegramCall('setMyCommands',{scope:{type:'all_group_chats'},commands:[{command:'latest',description:'Oxirgi 5 ta faol e’lon'},{command:'stats',description:'Platforma statistikasi'},{command:'rules',description:'Guruh qoidalari'}]}),
   telegramCall('setMyDescription',{description:'O‘zbekiston bo‘ylab yuk va transport topish, e’lon joylash va reyslarni boshqarish.'}),
   telegramCall('setMyShortDescription',{short_description:'Yukingizga yo‘l toping.'})
  ]);
  return {bot:`@${username}`,webhook:root+'/api?action=telegram-webhook'};
 })().catch(error=>{telegramSetup=null;throw error;});
 return telegramSetup;
}
async function sendBotMenu(chatId:number,name='foydalanuvchi'){await telegramSend(chatId,`Assalomu alaykum, ${name}!\n\nE-Logistika orqali sodda usulda yuk yoki transport e’loni bering, mos reyslarni toping va e’lonlaringizni boshqaring.`,listingBotMenuMarkup());}
type ContactStep='need_phone'|'verify_contact';
async function promptOwnContact(sql:DB,chatId:number,tgId:number,step:ContactStep,text:string,challengeId?:string|null){
 const prompt=await telegramSend(chatId,text,contactKeyboard);
 if(!Number.isSafeInteger(prompt.message_id)||prompt.message_id<=0)throw new Error('Telegram kontakt so\'rovi yaratilmadi.');
 await sql`INSERT INTO telegram_states(telegram_id,chat_id,step,challenge_id,contact_prompt_message_id)
  VALUES(${tgId},${chatId},${step},${challengeId||null},${prompt.message_id})
  ON CONFLICT(telegram_id) DO UPDATE SET chat_id=EXCLUDED.chat_id,step=EXCLUDED.step,
   challenge_id=EXCLUDED.challenge_id,contact_prompt_message_id=EXCLUDED.contact_prompt_message_id,updated_at=now()`;
}
async function sendBotAction(sql:DB,chatId:number,tgId:number,action:string){const users=await sql`SELECT * FROM users WHERE telegram_id=${tgId} AND NOT suspended`;const user=users[0];if(!user?.onboarding_complete){await telegramSend(chatId,'Avval ro‘yxatdan o‘ting: telefon raqamingizni yuboring.',contactKeyboard);return;}if(action==='profile')await telegramSend(chatId,`👤 ${user.name}\n📱 ${user.phone}\n🎯 Rol: ${user.role}\n${user.verified?'✅ Tasdiqlangan':'ℹ️ Hali administrator tasdiqlamagan'}`,botMenuMarkup());else if(action==='listings'){const rows=await sql`SELECT kind,title,origin,destination,status FROM listings WHERE owner_id=${user.id} ORDER BY created_at DESC LIMIT 8`;const text=rows.length?'📦 Oxirgi e’lonlaringiz:\n\n'+rows.map((r:any,i:number)=>`${i+1}. ${r.kind==='truck'?'🚚':'📦'} ${r.title}\n${r.origin} → ${r.destination} · ${r.status}`).join('\n\n'):'Sizda hali e’lon yo‘q.';await telegramSend(chatId,text,botMenuMarkup());}else if(action==='gps')await telegramSend(chatId,'📍 GPS ishlatish:\n1. Mini App ichida transport e’lonini yarating.\n2. Reyslarim bo‘limida “GPS ulash”ni bosing.\n3. Shu chatga Telegram “Jonli joylashuv” yuboring.',botMenuMarkup());else if(action==='app')await telegramSend(chatId,'E-Logistika Mini App’ni oching:',botMenuMarkup());else await telegramSend(chatId,'E-Logistika yordam:\n/start — bosh menyu\n/app — ilovani ochish\n/profile — profil\n/listings — e’lonlarim\n/help — yordam',botMenuMarkup());}
type BotListingDraft={kind?:'cargo'|'truck';origin?:string;destination?:string;pickup?:Point;dropoff?:Point;title?:string;weight?:number;body?:keyof typeof bodies;vehicle_count?:number;price?:number;price_currency?:ListingCurrency;price_label?:string;payment_term?:string;details?:string;temp_min?:number;temp_max?:number;requirements?:Record<string,unknown>;source_text?:string};
const botLocationKeyboard={keyboard:[[{text:'Joylashuvni yuborish',request_location:true}],[{text:'Bekor qilish'}]],resize_keyboard:true,one_time_keyboard:true,input_field_placeholder:'Manzil yozing yoki lokatsiya yuboring'};
const botBodyKeyboard={inline_keyboard:[[{text:'Tent',callback_data:'bot_body:tent'},{text:'Ref',callback_data:'bot_body:ref'}],[{text:'Mega / yopiq',callback_data:'bot_body:van'},{text:'Bort',callback_data:'bot_body:bort'}],[{text:'Manipulator',callback_data:'bot_body:manipulator'}],[{text:'Bekor qilish',callback_data:'bot_cancel'}]]};
function listingBotMenuMarkup(){const appUrl=process.env.APP_URL!;return {inline_keyboard:[[{text:'Yuk e’loni berish',callback_data:'create_cargo'},{text:'Mashina e’loni berish',callback_data:'create_truck'}],[{text:'E-Logistikani ochish',web_app:{url:appUrl}}],[{text:'Profilim',callback_data:'profile'},{text:'E’lonlarim',callback_data:'listings'}],[{text:'Yordam',callback_data:'help'}]]};}
async function setBotListingState(sql:DB,tgId:number,chatId:number,step:string,draft:BotListingDraft){await sql`INSERT INTO telegram_states(telegram_id,chat_id,step,draft) VALUES(${tgId},${chatId},${step},${JSON.stringify(draft)}::jsonb) ON CONFLICT(telegram_id) DO UPDATE SET chat_id=EXCLUDED.chat_id,step=EXCLUDED.step,draft=EXCLUDED.draft,challenge_id=NULL,updated_at=now()`;}
function botCityPoint(label:string):Point|undefined{
 const normalized=label.toLocaleLowerCase('ru').replace(/[’'`]/g,'').trim();
 const aliases:Record<string,string>={'ташкент':'Toshkent','тошкент':'Toshkent','самарканд':'Samarqand','самарқанд':'Samarqand','бухара':'Buxoro','бухоро':'Buxoro','фергана':"Farg'ona",'фарғона':"Farg'ona",'андижан':'Andijon','андижон':'Andijon','наманган':'Namangan','термез':'Termiz','термиз':'Termiz','москва':'Moskva','питер':'Sankt-Peterburg','санкт-петербург':'Sankt-Peterburg','ростов':'Rostov','краснодар':'Krasnodar','самара':'Samara','новосибирск':'Novosibirsk','истанбул':'Istanbul','варшава':'Varshava'};
 const key=Object.keys(cities).find(city=>city.toLocaleLowerCase('ru').replace(/[’'`]/g,'')===normalized)||aliases[normalized];
 return key?cities[key]:undefined;
}
function knownBotPoint(label:string):Point|undefined{
 const normalized=label.toLocaleLowerCase('ru').replace(/[’'`]/g,'').replace(/\s+/g,' ').trim();
 const aliases:Record<string,string>={
  'ташкент':'Toshkent','тошкент':'Toshkent','самарканд':'Samarqand','самарқанд':'Samarqand','бухара':'Buxoro','бухоро':'Buxoro',
  'фергана':"Farg'ona",'фарғона':"Farg'ona",'андижан':'Andijon','андижон':'Andijon','наманган':'Namangan','термез':'Termiz','термиз':'Termiz',
  'москва':'Moskva','питер':'Sankt-Peterburg','санкт-петербург':'Sankt-Peterburg','ростов':'Rostov','краснодар':'Krasnodar',
  'самара':'Samara','новосибирск':'Novosibirsk','стамбул':'Istanbul','варшава':'Varshava'
 };
 const key=Object.keys(cities).find(city=>city.toLocaleLowerCase('ru').replace(/[’'`]/g,'')===normalized)||aliases[normalized];
 return key?cities[key]:undefined;
}
async function resolveBotPoint(label:string):Promise<{label:string;point:Point}|null>{
 const local=knownBotPoint(label)||botCityPoint(label);if(local)return {label:label.trim(),point:local};
 const key=process.env.YANDEX_GEOCODER_API_KEY;if(!key)return null;
 try{const params=new URLSearchParams({apikey:key,geocode:label,format:'json',results:'1',lang:'ru_RU',bbox:'-15,15~145,76',rspn:'1'}),response=await fetch('https://geocode-maps.yandex.ru/1.x/?'+params,{signal:AbortSignal.timeout(8000)});if(!response.ok)return null;const data=await response.json(),geo=data.response?.GeoObjectCollection?.featureMember?.[0]?.GeoObject,point=pointSchema.safeParse(String(geo?.Point?.pos||'').trim().split(/\s+/).map(Number)),resolved=String(geo?.metaDataProperty?.GeocoderMetaData?.text||label).trim().slice(0,100);return point.success?{label:resolved,point:point.data}:null;}catch{return null;}
}
function botListingPreview(draft:BotListingDraft){return `${draft.kind==='truck'?'🚛 BO\'SH MASHINA':'📦 YANGI YUK'}\n\n${draft.origin} ➜ ${draft.destination}\n📦 ${draft.title} · ${draft.weight} t\n🚛 ${draft.vehicle_count&&draft.vehicle_count>1?draft.vehicle_count+' ta ':''}${draft.body?bodies[draft.body]:''}${draft.kind==='cargo'?' kerak':''}\n💰 ${draft.price_label||'Kelishiladi'}\n💳 ${draft.payment_term||'Kelishiladi'}${draft.details?`\n📌 ${draft.details}`:''}`;}
async function createBotListing(sql:DB,tgId:number,draft:BotListingDraft){
 const users=await sql`SELECT * FROM users WHERE telegram_id=${tgId} AND onboarding_complete AND NOT suspended`;const user=users[0];if(!user)throw new Error('Avval /start orqali ro’yxatdan o’ting.');
 const parsed=z.object({kind:z.enum(['cargo','truck']),origin:z.string().min(2).max(100),destination:z.string().min(2).max(100),pickup:pointSchema,dropoff:pointSchema,title:z.string().min(2).max(120),weight:z.number().positive().max(100),body:z.enum(['tent','ref','bort','van','manipulator']),vehicle_count:z.number().int().min(1).max(100).default(1),price:z.number().int().min(0).max(1_000_000_000).default(0),price_currency:z.enum(['UZS','USD','EUR','RUB','KZT']).default('UZS'),price_label:z.string().max(80).default(''),payment_term:z.string().max(120).default('Kelishiladi'),details:z.string().max(800).default(''),temp_min:z.number().min(-40).max(40).optional(),temp_max:z.number().min(-40).max(40).optional(),requirements:z.record(z.string(),z.unknown()).default({}),source_text:z.string().max(6000).default('')}).parse(draft);
 if(parsed.kind==='cargo'&&user.role==='driver'||parsed.kind==='truck'&&user.role==='shipper')throw new Error('Profil rolingiz bu turdagi e’lonni joylashga mos emas. Profilni yangilang.');
 const points=[parsed.pickup,parsed.dropoff];let route:Point[],routeKind:'road'|'approximate',distanceKm:number;try{const road=(await osrmRoutes(points))[0];route=road.route;routeKind='road';distanceKm=road.distance_km;}catch{const approximate=drawnRoute(points);route=approximate.route;routeKind='approximate';distanceKm=approximate.distance_km;}
 const id=randomUUID(),now=Date.now(),departure=new Date(now+2*3600000).toISOString(),expiry=new Date(now+50*3600000).toISOString();
 const description=[parsed.details].filter(Boolean).join('\n');
 const stops=[{label:parsed.origin,point:parsed.pickup,note:'',confirmed:true},{label:parsed.destination,point:parsed.dropoff,note:'',confirmed:true}];
 const rows=await sql`INSERT INTO listings(id,owner_id,kind,title,origin,destination,pickup,dropoff,position,stops,route_guides,cargo_lots,route,route_kind,distance_km,weight,volume,length,free_weight,free_volume,free_length,body,vehicle,payment,payment_term,price,price_currency,price_label,vehicle_count,weight_scope,requirements,source_text,departure,expires_at,dogruz,urgent,description,plate,loading,temp_min,temp_max,handling,private_handling,photos) VALUES(${id},${user.id},${parsed.kind},${parsed.title},${parsed.origin},${parsed.destination},${JSON.stringify(parsed.pickup)}::jsonb,${JSON.stringify(parsed.dropoff)}::jsonb,${JSON.stringify(parsed.pickup)}::jsonb,${JSON.stringify(stops)}::jsonb,'[]'::jsonb,'[]'::jsonb,${JSON.stringify(route)}::jsonb,${routeKind},${distanceKm},${parsed.weight},0,0,${parsed.weight},0,0,${parsed.body},'fura','cash',${parsed.payment_term},${parsed.price},${parsed.price_currency},${parsed.price_label},${parsed.vehicle_count},'total',${JSON.stringify(parsed.requirements)}::jsonb,${parsed.source_text},${departure},${expiry},true,false,${description},'','rear',${parsed.temp_min??null},${parsed.temp_max??null},'{}'::jsonb,'{}'::jsonb,'[]'::jsonb) RETURNING *`;
 await Promise.allSettled([flushDispatch(sql,telegramSend,{listing:id}),publishTelegramListing(sql,id)]);return rows[0];
}
async function continueBotListing(sql:DB,chatId:number,tgId:number,draft:BotListingDraft){
 const next=!draft.pickup?'bot_origin':!draft.dropoff?'bot_destination':!draft.title?'bot_title':!draft.weight?'bot_weight':!draft.body?'bot_body':!draft.vehicle_count?'bot_vehicle_count':draft.price_label===undefined?'bot_price':!draft.payment_term?'bot_payment':'bot_confirm';
 await setBotListingState(sql,tgId,chatId,next,draft);
 if(next==='bot_confirm'){
  await telegramCall('sendMessage',{chat_id:chatId,text:botListingPreview(draft),reply_markup:{inline_keyboard:[[{text:"E'lonni joylash",callback_data:'bot_publish'}],[{text:'Boshidan tahrirlash',callback_data:draft.kind==='cargo'?'create_cargo':'create_truck'},{text:'Bekor qilish',callback_data:'bot_cancel'}]]}});
  return;
 }
 const prompts:Record<string,string>={bot_origin:'Qayerdan olinadi? Shaharni yozing yoki lokatsiya yuboring.',bot_destination:'Qayerga yetkaziladi? Shaharni yozing yoki lokatsiya yuboring.',bot_title:"Nima yuk? Masalan: yong'oq yoki tekstil.",bot_weight:"Og'irligi necha tonna? Masalan: 22",bot_body:'Qanday kuzov kerak?',bot_vehicle_count:'Nechta mashina kerak? Masalan: 1',bot_price:'Fraxt qancha? Masalan: 4800 USD yoki Kelishiladi.',bot_payment:"To'lov qanday? Masalan: 50% avans, qolgani tushirganda."};
 await telegramSend(chatId,prompts[next],next==='bot_origin'||next==='bot_destination'?botLocationKeyboard:next==='bot_body'?botBodyKeyboard:removeKeyboard);
}
async function startBotListing(sql:DB,chatId:number,tgId:number,kind:'cargo'|'truck'){
 const users=await sql`SELECT role,onboarding_complete FROM users WHERE telegram_id=${tgId} AND NOT suspended`;if(!users[0]?.onboarding_complete){await telegramSend(chatId,'Avval /start orqali ro’yxatdan o’ting.',contactKeyboard);return;}if(kind==='cargo'&&users[0].role==='driver'||kind==='truck'&&users[0].role==='shipper'){await telegramSend(chatId,'Profil rolingiz bu e’lon turiga mos emas. Profilni Mini App yoki bot orqali o’zgartiring.',listingBotMenuMarkup());return;}
 await setBotListingState(sql,tgId,chatId,'bot_origin',{kind});await telegramSend(chatId,`1/8. ${kind==='cargo'?'Yuk qayerdan olinadi?':'Mashina qayerdan yo’lga chiqadi?'}\n\nShahar/manzilni yozing yoki Telegram lokatsiyasini yuboring.`,botLocationKeyboard);
}
async function startParsedBotListing(sql:DB,chatId:number,tgId:number,text:string){
 const users=await sql`SELECT role,onboarding_complete FROM users WHERE telegram_id=${tgId} AND NOT suspended`;
 if(!users[0]?.onboarding_complete)return false;
 const parsed=parseListingText(text);
 if(!parsed.origin&&!parsed.destination&&!parsed.title&&!parsed.weight)return false;
 const kind:BotListingDraft['kind']=users[0].role==='driver'?'truck':'cargo';
 const origin=parsed.origin?await resolveBotPoint(parsed.origin):null,destination=parsed.destination?await resolveBotPoint(parsed.destination):null;
 const details=[parsed.customs_place?`Bojxona: ${parsed.customs_place}`:'',parsed.requirements.join(', ')].filter(Boolean).join('. ');
 const draft:BotListingDraft={kind,origin:origin?.label,destination:destination?.label,pickup:origin?.point,dropoff:destination?.point,title:parsed.title,weight:parsed.weight,body:parsed.body,vehicle_count:parsed.vehicle_count||1,price:parsed.price||0,price_currency:parsed.currency||'UZS',price_label:parsed.price_label,payment_term:parsed.payment_term||'Kelishiladi',details,temp_min:parsed.temp_min,temp_max:parsed.temp_max,requirements:{customs_place:parsed.customs_place||'',conditions:parsed.requirements},source_text:parsed.source_text};
 await telegramSend(chatId,"E'londan asosiy ma'lumotlar olindi. Faqat yetishmagan ma'lumot so'raladi.",removeKeyboard);
 await continueBotListing(sql,chatId,tgId,draft);
 return true;
}
async function createContactRequest(sql:DB,listingId:string,requesterId:string){
 const rows=await sql`SELECT l.id,l.title,l.origin,l.destination,l.owner_id,u.telegram_id,u.telegram_username owner_username,r.name requester_name,r.telegram_username requester_username FROM listings l JOIN users u ON u.id=l.owner_id JOIN users r ON r.id=${requesterId} WHERE l.id=${listingId} AND l.owner_id<>${requesterId} AND l.status IN ('active','booked') AND NOT u.suspended AND NOT r.suspended`;
 if(!rows.length)fail(404,'E\'lon faol emas yoki egasi topilmadi.');
 const row=rows[0],requestId=randomUUID(),message=`Salom, ${row.origin} → ${row.destination} yo'nalishidagi «${row.title}» e'loni bo'yicha yozyapman.`;
 await sql`INSERT INTO contact_requests(id,listing_id,requester_id,owner_id,message) VALUES(${requestId},${listingId},${requesterId},${row.owner_id},${message})`;
 if(row.telegram_id){
  const direct=telegramOwnerLink(row.requester_username,null,message),buttons=[...(direct?[{text:'Murojaatchiga yozish',url:direct}]:[]),{text:'Bot orqali javob',callback_data:`contact_reply:${requestId}`}];
  try{await telegramCall('sendMessage',{chat_id:Number(row.telegram_id),text:`📩 Yangi murojaat\n\n${row.requester_name}\n${row.origin} ➜ ${row.destination}\n${row.title}`,reply_markup:{inline_keyboard:[buttons]}});}catch(error){await sql`UPDATE contact_requests SET status='failed',updated_at=now() WHERE id=${requestId}`;console.error('Telegram contact delivery failed',{requestId,error});}
 }
 const ownerMessage=`Salom, ${row.origin} → ${row.destination} yo'nalishidagi «${row.title}» e'loni bo'yicha yozyapman.`;
 return {request_id:requestId,telegram_link:telegramOwnerLink(row.owner_username,row.telegram_id,ownerMessage)||telegramContactLink(listingId)};
}
async function webhook(req:IncomingMessage,sql:DB,body:any){
 if(!process.env.TELEGRAM_WEBHOOK_SECRET||req.headers['x-telegram-bot-api-secret-token']!==process.env.TELEGRAM_WEBHOOK_SECRET)fail(403,'Webhook imzosi noto‘g‘ri.');
 const updateId=Number(body.update_id);if(!Number.isSafeInteger(updateId))return {ok:true};
 const fresh=await sql`INSERT INTO telegram_updates(update_id) VALUES(${updateId}) ON CONFLICT DO NOTHING RETURNING update_id`;if(!fresh.length)return {ok:true};
 try{
  const callback=body.callback_query;
   if(callback?.from?.id&&callback.message?.chat){
    const chatId=Number(callback.message.chat.id),tgId=Number(callback.from.id),action=String(callback.data||'');
    if(action.startsWith('listing_close:')){
     const parsed=z.uuid().safeParse(action.slice(14));
     if(!parsed.success){await telegramCall('answerCallbackQuery',{callback_query_id:callback.id,text:'E’lon havolasi noto‘g‘ri.',show_alert:true});return {ok:true};}
     const rows=await sql`SELECT l.owner_id FROM listings l JOIN users u ON u.id=l.owner_id WHERE l.id=${parsed.data} AND u.telegram_id=${tgId}`;
     if(!rows.length){await telegramCall('answerCallbackQuery',{callback_query_id:callback.id,text:'Faqat e’lon egasi yopishi mumkin.',show_alert:true});return {ok:true};}
     await sql`SELECT close_listing(${parsed.data},${rows[0].owner_id})`;await closeTelegramListingPosts(sql,parsed.data);
     await telegramCall('answerCallbackQuery',{callback_query_id:callback.id,text:'E’lon yopildi.'});return {ok:true};
    }
    await telegramCall('answerCallbackQuery',{callback_query_id:callback.id});
    if(callback.message.chat.type!=='private')return {ok:true};
    if(action==='create_cargo'||action==='create_truck'){await startBotListing(sql,chatId,tgId,action==='create_cargo'?'cargo':'truck');return {ok:true};}
     if(action==='bot_cancel'){await sql`DELETE FROM telegram_states WHERE telegram_id=${tgId}`;await telegramSend(chatId,'Amal bekor qilindi.',listingBotMenuMarkup());return {ok:true};}
     if(action.startsWith('contact_reply:')){const requestId=z.uuid().safeParse(action.slice(14));if(!requestId.success){await telegramSend(chatId,'Murojaat eskirgan.');return {ok:true};}const requests=await sql`SELECT cr.id FROM contact_requests cr JOIN users u ON u.id=cr.owner_id WHERE cr.id=${requestId.data} AND u.telegram_id=${tgId} AND cr.status IN ('sent','read')`;if(!requests.length){await telegramSend(chatId,'Murojaat topilmadi yoki yopilgan.');return {ok:true};}await setBotListingState(sql,tgId,chatId,'contact_reply',{source_text:requestId.data});await telegramSend(chatId,'Javobingizni bitta xabarda yozing. Bot uni murojaatchiga yetkazadi.',removeKeyboard);return {ok:true};}
    if(action.startsWith('bot_body:')){const bodyType=action.slice(9),stateRows=await sql`SELECT step,draft FROM telegram_states WHERE telegram_id=${tgId}`,state=stateRows[0];if(state?.step!=='bot_body'||!Object.hasOwn(bodies,bodyType)){await telegramSend(chatId,"Bu tanlov eskirgan. Yangi e'lonni bosh menyudan boshlang.",listingBotMenuMarkup());return {ok:true};}const draft={...(state.draft as BotListingDraft),body:bodyType as keyof typeof bodies};await continueBotListing(sql,chatId,tgId,draft);return {ok:true};}
    if(action==='bot_publish'){const stateRows=await sql`SELECT step,draft FROM telegram_states WHERE telegram_id=${tgId}`,state=stateRows[0];if(state?.step!=='bot_confirm'){await telegramSend(chatId,'Tasdiqlash eskirgan. Yangi e’lonni bosh menyudan boshlang.',listingBotMenuMarkup());return {ok:true};}try{const row=await createBotListing(sql,tgId,state.draft as BotListingDraft);await sql`DELETE FROM telegram_states WHERE telegram_id=${tgId}`;await telegramSend(chatId,`E’lon muvaffaqiyatli joylandi.\n\n${row.origin} -> ${row.destination}`,listingBotMenuMarkup());}catch(error){await telegramSend(chatId,error instanceof Error?error.message:'E’lonni joylab bo’lmadi. Qayta urinib ko’ring.');}return {ok:true};}
   if(action.startsWith('role_')){const role=action.slice(5);if(!['driver','shipper','dispatcher'].includes(role)){await telegramSend(chatId,'Rol noto‘g‘ri tanlandi. /start orqali qayta urinib ko‘ring.');return {ok:true};}const states=await sql`SELECT step FROM telegram_states WHERE telegram_id=${tgId}`;if(states[0]?.step!=='need_role'){await telegramSend(chatId,'Bu rol tanlovi eskirgan. /start orqali profilingizni tekshiring.');return {ok:true};}const rows=await sql`UPDATE users SET role=${role},onboarding_complete=true WHERE telegram_id=${tgId} AND phone_verified_at IS NOT NULL RETURNING *`;if(!rows.length){await telegramSend(chatId,'Avval telefon raqamingizni tasdiqlang.',contactKeyboard);return {ok:true};}await sql`DELETE FROM telegram_states WHERE telegram_id=${tgId}`;await sendBotMenu(chatId,rows[0].name);return {ok:true};}
    if(action==='profile'){const users=await sql`SELECT * FROM users WHERE telegram_id=${tgId} AND NOT suspended`,profile=users[0];if(!profile){await telegramSend(chatId,'Avval /start orqali ro’yxatdan o’ting.',contactKeyboard);return {ok:true};}await telegramSend(chatId,`${profile.name}\n${profile.phone}\nRol: ${profile.role}\n${profile.verified?'Tasdiqlangan profil':'Administrator tasdig’i kutilmoqda'}`,{inline_keyboard:[[{text:'Haydovchi',callback_data:'profile_role_driver'},{text:'Yuk egasi',callback_data:'profile_role_shipper'}],[{text:'Dispetcher (ikkalasi)',callback_data:'profile_role_dispatcher'}],[{text:'Bosh menyu',callback_data:'help'}]]});return {ok:true};}
    if(action.startsWith('profile_role_')){const role=action.slice(13);if(!['driver','shipper','dispatcher'].includes(role)){await telegramSend(chatId,'Rol noto’g’ri.');return {ok:true};}const rows=await sql`UPDATE users SET role=${role},verified=false WHERE telegram_id=${tgId} AND onboarding_complete AND NOT suspended RETURNING name`;if(!rows.length){await telegramSend(chatId,'Profil topilmadi. /start orqali qayta kiring.');return {ok:true};}await telegramSend(chatId,'Profil roli yangilandi.',listingBotMenuMarkup());return {ok:true};}
    await sendBotAction(sql,chatId,tgId,action);
   return {ok:true};
  }
   const m=body.message||body.edited_message;if(!m?.from?.id)return {ok:true};
   const tgId=Number(m.from.id),chatId=Number(m.chat.id),text=String(m.text||'').trim();
   if(['group','supergroup'].includes(String(m.chat?.type))){
    if(!text.startsWith('/'))return {ok:true};
    const linked=await sql`SELECT settings FROM telegram_destinations WHERE kind='group' AND chat_id=${String(chatId)}::bigint AND enabled`;
    if(!linked.length)return {ok:true};
    const command=text.split(/[@\s]/,1)[0].toLowerCase(),thread=m.message_thread_id?{message_thread_id:Number(m.message_thread_id)}:{};
    if(command==='/latest'){
     const rows=await sql`SELECT l.id,l.kind,l.title,l.origin,l.destination,l.weight,l.price FROM listings l WHERE l.status='active' AND l.expires_at>now() ORDER BY l.created_at DESC LIMIT 5`;
     const message=rows.length?'<b>🔥 Oxirgi faol e’lonlar</b>\n\n'+rows.map((row:any,index:number)=>`${index+1}. ${row.kind==='cargo'?'📦':'🚚'} <b>${telegramHtml(row.title)}</b>\n${telegramHtml(row.origin)} → ${telegramHtml(row.destination)} · ${Number(row.weight)} t${Number(row.price)?` · ${new Intl.NumberFormat('uz-UZ').format(Number(row.price))} so‘m`:''}`).join('\n\n'):'Hozircha faol e’lon yo‘q.';
     await telegramCall('sendMessage',{chat_id:chatId,...thread,text:message,parse_mode:'HTML',link_preview_options:{is_disabled:true}});return {ok:true};
    }
    if(command==='/stats'){
     const rows=await sql`SELECT count(*) FILTER(WHERE kind='cargo') cargo,count(*) FILTER(WHERE kind='truck') trucks FROM listings WHERE status='active' AND expires_at>now()`;const trips=await sql`SELECT count(*) total FROM bookings WHERE status IN('accepted','loaded')`;
     await telegramCall('sendMessage',{chat_id:chatId,...thread,text:`<b>📊 E-Logistika hozir</b>\n\n📦 Faol yuklar: <b>${rows[0]?.cargo||0}</b>\n🚚 Bo‘sh transportlar: <b>${rows[0]?.trucks||0}</b>\n🤝 Jarayondagi reyslar: <b>${trips[0]?.total||0}</b>`,parse_mode:'HTML'});return {ok:true};
    }
    if(command==='/rules'){
     await telegramCall('sendMessage',{chat_id:chatId,...thread,text:'<b>🛡 Guruh qoidalari</b>\n\n1. Shaxsiy karta, SMS kod yoki parol yubormang.\n2. Narx, vaqt va yuk holatini ikki tomon aniq kelishsin.\n3. Shubhali e’lonni ilovadagi “Shikoyat” orqali yuboring.\n4. E’lon tugagach egasi “E’lonni yopish” tugmasini bossin.',parse_mode:'HTML'});return {ok:true};
    }
    return {ok:true};
   }
   if(m.chat?.type!=='private')return {ok:true};
  if(text.startsWith('/start')){
   const start=text.split(/\s+/,2)[1]||'';
   if(start.startsWith('verify_')){
    const raw=start.slice(7),rows=await sql`SELECT id FROM phone_verifications WHERE link_token_hash=${digest(raw)} AND used_at IS NULL AND expires_at>now()`;
    if(!rows.length){await telegramSend(chatId,'Tasdiqlash havolasi eskirgan yoki noto‘g‘ri. Saytdan yangi kod so‘rang.',removeKeyboard);return {ok:true};}
    await promptOwnContact(sql,chatId,tgId,'verify_contact','Web ro‘yxatdan o‘tishni tasdiqlash uchun faqat pastdagi «Telefon raqamimni yuborish» tugmasini bosing. Boshqa shaxs kontakti va qo‘lda yuborilgan raqam qabul qilinmaydi.',String(rows[0].id));
    return {ok:true};
   }
     if(start.startsWith('contact_')){const listingId=z.uuid().safeParse(start.slice(8));if(!listingId.success){await telegramSend(chatId,'E\'lon havolasi noto\'g\'ri.');return {ok:true};}const requesters=await sql`SELECT id,onboarding_complete FROM users WHERE telegram_id=${tgId} AND NOT suspended`;if(!requesters[0]?.onboarding_complete){await promptOwnContact(sql,chatId,tgId,'need_phone','E\'lon egasiga yozish uchun avval telefoningizni tasdiqlang.');return {ok:true};}const result=await createContactRequest(sql,listingId.data,String(requesters[0].id));await telegramSend(chatId,'Murojaatingiz e\'lon egasiga yetkazildi.',{inline_keyboard:[...(result.telegram_link?[[{text:'Egasi bilan chatni ochish',url:result.telegram_link}]]:[]),[{text:'Bosh menyu',callback_data:'help'}]]});return {ok:true};}
     const users=await sql`SELECT * FROM users WHERE telegram_id=${tgId} AND NOT suspended`;if(users[0]?.onboarding_complete){await sendBotMenu(chatId,users[0].name);return {ok:true};}if(users[0]?.phone_verified_at){await sql`INSERT INTO telegram_states(telegram_id,chat_id,step) VALUES(${tgId},${chatId},'need_role') ON CONFLICT(telegram_id) DO UPDATE SET chat_id=EXCLUDED.chat_id,step='need_role',challenge_id=NULL,updated_at=now()`;await telegramSend(chatId,"Telefoningiz tasdiqlangan. Ro'yxatdan o'tishni yakunlash uchun rolingizni tanlang.",roleKeyboard);return {ok:true};}
   await promptOwnContact(sql,chatId,tgId,'need_phone','E-Logistika ro‘yxatdan o‘tishi 2 qadamdan iborat.\n\n1️⃣ Pastdagi tugma orqali aynan o‘zingizning telefon raqamingizni yuboring.\n2️⃣ Ism va familiyangizni yozing.\n\nBoshqa shaxs kontakti qabul qilinmaydi.');return {ok:true};
  }
  const stateRows=await sql`SELECT * FROM telegram_states WHERE telegram_id=${tgId}`;const state=stateRows[0];
   if(text==='/cancel'||text==='Bekor qilish'){await sql`DELETE FROM telegram_states WHERE telegram_id=${tgId}`;await telegramSend(chatId,'Amal bekor qilindi.',listingBotMenuMarkup());return {ok:true};}
   if(text==='/new'){await telegramSend(chatId,'Qanday e’lon bermoqchisiz?',{inline_keyboard:[[{text:'Yuk e’loni',callback_data:'create_cargo'},{text:'Mashina e’loni',callback_data:'create_truck'}]]});return {ok:true};}
   if(state&&String(state.step).startsWith('bot_')){
    const draft={...((state.draft||{}) as BotListingDraft)},step=String(state.step);
    if(step==='bot_origin'||step==='bot_destination'){
     let selected:{label:string;point:Point}|null=null;
     if(m.location){const point=pointSchema.safeParse([Number(m.location.longitude),Number(m.location.latitude)]);if(point.success)selected={label:mapLocationLabel(point.data),point:point.data};}
     else if(text&&!text.startsWith('/'))selected=await resolveBotPoint(text);
     if(!selected){await telegramSend(chatId,'Manzil topilmadi. Shahar nomini aniqroq yozing yoki Telegram orqali lokatsiya yuboring.',botLocationKeyboard);return {ok:true};}
     if(step==='bot_origin'){draft.origin=selected.label;draft.pickup=selected.point;}
     else{draft.destination=selected.label;draft.dropoff=selected.point;}
     await continueBotListing(sql,chatId,tgId,draft);return {ok:true};
    }
    if(step==='bot_title'){if(!text||text.startsWith('/')||text.length<2||text.length>120){await telegramSend(chatId,"Nom 2-120 ta belgidan iborat bo'lsin. Masalan: quruq meva");return {ok:true};}draft.title=text;await continueBotListing(sql,chatId,tgId,draft);return {ok:true};}
    if(step==='bot_weight'){const weight=Number(text.replace(',','.').match(/\d+(?:\.\d+)?/)?.[0]);if(!Number.isFinite(weight)||weight<=0||weight>100){await telegramSend(chatId,"Og'irlikni 0 dan katta va 100 tonnagacha son bilan yozing. Masalan: 22");return {ok:true};}draft.weight=weight;await continueBotListing(sql,chatId,tgId,draft);return {ok:true};}
    if(step==='bot_vehicle_count'){const count=Number(text);if(!Number.isInteger(count)||count<1||count>100){await telegramSend(chatId,'Mashina sonini 1 dan 100 gacha butun son bilan yozing. Masalan: 2');return {ok:true};}draft.vehicle_count=count;await continueBotListing(sql,chatId,tgId,draft);return {ok:true};}
    if(step==='bot_price'){if(!text||text.startsWith('/')||text.length>80){await telegramSend(chatId,'Fraxtni qisqa yozing. Masalan: 4000 USD yoki Kelishiladi');return {ok:true};}const parsedPrice=parseListingText(`Fraxt: ${text}`);draft.price=parsedPrice.price||0;draft.price_currency=parsedPrice.currency||'UZS';draft.price_label=/kelishiladi|договор/iu.test(text)?'Kelishiladi':parsedPrice.price_label||text;await continueBotListing(sql,chatId,tgId,draft);return {ok:true};}
    if(step==='bot_payment'){if(!text||text.startsWith('/')||text.length>120){await telegramSend(chatId,"To'lov shartini 120 belgigacha yozing.");return {ok:true};}draft.payment_term=text;await continueBotListing(sql,chatId,tgId,draft);return {ok:true};}
    if(step==='bot_details'){if(!text||text.startsWith('/')||text.length>800){await telegramSend(chatId,'Izohni 800 belgigacha yozing yoki “yo’q” deb yuboring.');return {ok:true};}draft.details=/^(yo['’]?q|-|нет)$/i.test(text)?'':text;await setBotListingState(sql,tgId,chatId,'bot_confirm',draft);await telegramCall('sendMessage',{chat_id:chatId,text:botListingPreview(draft),reply_markup:{inline_keyboard:[[{text:'E’lonni joylash',callback_data:'bot_publish'}],[{text:'Bekor qilish',callback_data:'bot_cancel'}]]}});return {ok:true};}
    if(step==='bot_confirm'){await telegramSend(chatId,'E’lon tayyor. Pastdagi “E’lonni joylash” tugmasini bosing yoki /cancel yuboring.');return {ok:true};}
   }
   if(state?.step==='contact_reply'&&text&&!text.startsWith('/')){const requestId=z.uuid().safeParse((state.draft as BotListingDraft|undefined)?.source_text);if(!requestId.success){await sql`DELETE FROM telegram_states WHERE telegram_id=${tgId}`;await telegramSend(chatId,'Murojaat holati eskirgan.');return {ok:true};}const requests=await sql`SELECT cr.id,r.telegram_id,l.origin,l.destination FROM contact_requests cr JOIN users o ON o.id=cr.owner_id JOIN users r ON r.id=cr.requester_id JOIN listings l ON l.id=cr.listing_id WHERE cr.id=${requestId.data} AND o.telegram_id=${tgId}`;if(!requests[0]?.telegram_id){await telegramSend(chatId,'Murojaatchining Telegram hisobi topilmadi.');return {ok:true};}await telegramSend(Number(requests[0].telegram_id),`📩 E'lon egasidan javob\n${requests[0].origin} ➜ ${requests[0].destination}\n\n${text.slice(0,1000)}`);await sql`UPDATE contact_requests SET status='replied',updated_at=now() WHERE id=${requestId.data}`;await sql`DELETE FROM telegram_states WHERE telegram_id=${tgId}`;await telegramSend(chatId,'Javob yetkazildi.',listingBotMenuMarkup());return {ok:true};}
   if(m.contact){
   if(!body.message||!state||!['need_phone','verify_contact'].includes(String(state.step))){await telegramSend(chatId,'Kontakt faqat ro‘yxatdan o‘tish jarayonida qabul qilinadi. Saytdagi «Telegram botni ochish» tugmasidan qayta boshlang.',removeKeyboard);return {ok:true};}
   const checked=verifyOwnSharedContact(m,Number(state.contact_prompt_message_id));
    if(checked.ok===false){
    const reason=checked.reason==='invalid-phone'?'Hozircha faqat +998 formatidagi O‘zbekiston raqamlari qo‘llanadi.':'Boshqa odam kontakti, yo‘naltirilgan kontakt yoki qo‘lda yuborilgan raqam qabul qilinmaydi.';
    await promptOwnContact(sql,chatId,tgId,state.step,`${reason}\n\nFaqat pastdagi «Telefon raqamimni yuborish» tugmasini bosing.`,state.challenge_id?String(state.challenge_id):null);
    return {ok:true};
   }
   const phone=checked.phone;
   if(state.step==='verify_contact'&&state.challenge_id){
    const code=String(randomInt(100000,1000000)),challengeId=String(state.challenge_id);
    const claimed=await sql`UPDATE phone_verifications
     SET code_hash=${digest(`${challengeId}:${code}`)},telegram_id=${tgId},chat_id=${chatId},code_expires_at=now()+interval '10 minutes',attempts=0
     WHERE id=${challengeId} AND phone=${phone} AND telegram_id IS NULL AND used_at IS NULL AND expires_at>now()
     RETURNING id`;
    if(!claimed.length){await promptOwnContact(sql,chatId,tgId,'verify_contact','Kontakt saytda kiritilgan raqamga mos emas yoki tasdiqlash havolasi eskirgan. Saytdan yangi havola olib, faqat o‘z raqamingizni yuboring.',challengeId);return {ok:true};}
    await sql`DELETE FROM telegram_states WHERE telegram_id=${tgId}`;
    await telegramSend(chatId,`✅ Telefon tasdiqlandi.\n\nE-Logistika saytidagi tasdiqlash kodi: ${code}\n\nKod 10 daqiqa amal qiladi. Uni hech kimga bermang.`,removeKeyboard);return {ok:true};
   }
   if(state.step!=='need_phone'){await telegramSend(chatId,'Kontaktni qabul qilish holati eskirgan. /start orqali qayta boshlang.',removeKeyboard);return {ok:true};}
   const byPhone=await sql`SELECT * FROM users WHERE phone=${phone}`;const byTelegram=await sql`SELECT * FROM users WHERE telegram_id=${tgId}`;if(byPhone[0]?.telegram_id&&Number(byPhone[0].telegram_id)!==tgId){await telegramSend(chatId,'Bu telefon boshqa Telegram hisobiga ulangan. Administratorga murojaat qiling.',removeKeyboard);return {ok:true};}if(byPhone[0]&&byTelegram[0]&&byPhone[0].id!==byTelegram[0].id){await telegramSend(chatId,'Telefon va Telegram hisoblari turli profillarga ulangan. Administratorga murojaat qiling.',removeKeyboard);return {ok:true};}
   if(byPhone[0])await sql`UPDATE users SET telegram_id=${tgId},telegram_username=${m.from.username||null},phone_verified_at=now() WHERE id=${byPhone[0].id}`;
   else if(byTelegram[0])await sql`UPDATE users SET phone=${phone},phone_verified_at=now(),telegram_username=${m.from.username||null} WHERE id=${byTelegram[0].id}`;
   else await sql`INSERT INTO users(telegram_id,telegram_username,name,phone,phone_verified_at) VALUES(${tgId},${m.from.username||null},${`${m.from.first_name||''} ${m.from.last_name||''}`.trim().slice(0,80)||'Telegram foydalanuvchi'},${phone},now())`;
   await sql`INSERT INTO telegram_states(telegram_id,chat_id,step) VALUES(${tgId},${chatId},'need_name') ON CONFLICT(telegram_id) DO UPDATE SET chat_id=EXCLUDED.chat_id,step='need_name',challenge_id=NULL,updated_at=now()`;await telegramSend(chatId,'✅ Telefon tasdiqlandi. Endi ism va familiyangizni bitta xabarda yozing. Masalan: Jasurbek Aliyev',removeKeyboard);return {ok:true};
  }
   if(state?.step==='need_name'&&text&&!text.startsWith('/')){if(text.length<2||text.length>80){await telegramSend(chatId,'Ism va familiya 2–80 belgidan iborat bo‘lsin. Qayta yozing.');return {ok:true};}const rows=await sql`UPDATE users SET name=${text} WHERE telegram_id=${tgId} AND phone_verified_at IS NOT NULL RETURNING *`;if(!rows.length){await telegramSend(chatId,'Avval telefon raqamingizni tasdiqlang.',contactKeyboard);return {ok:true};}await sql`UPDATE telegram_states SET step='need_role',updated_at=now() WHERE telegram_id=${tgId}`;await telegramSend(chatId,'Oxirgi qadam: E-Logistika’dan qaysi rolda foydalanasiz?',roleKeyboard);return {ok:true};}
  if(m.location&&m.location.live_period){
   const p=pointSchema.safeParse([m.location.longitude,m.location.latitude]),timestamp=Number(m.edit_date||m.date)*1000;
   if(p.success&&Number.isFinite(timestamp)&&timestamp>=Date.now()-6*3600000&&timestamp<=Date.now()+30000){
    const at=new Date(timestamp).toISOString();
    const rows=await sql`UPDATE listings l SET position=${JSON.stringify(p.data)}::jsonb,gps_at=${at},updated_at=now()
     FROM users u WHERE u.telegram_id=${tgId} AND NOT u.suspended AND l.id=u.tracking_trip AND l.owner_id=u.id
      AND l.kind='truck' AND l.status='active' AND l.expires_at>now() AND (l.gps_at IS NULL OR l.gps_at<${at}::timestamptz)
     RETURNING l.id`;
    if(body.message&&rows.length)await telegramSend(chatId,'📍 Jonli joylashuv faol reysga ulandi.');
   }
   return {ok:true};
  }
  if(['/app','/profile','/listings','/help'].includes(text)||['🚀 Ilovani ochish','👤 Profilim','📦 E’lonlarim','❓ Yordam'].includes(text)){const action=text.includes('profile')||text.includes('Profil')?'profile':text.includes('listing')||text.includes('E’lon')?'listings':text.includes('help')||text.includes('Yordam')?'help':'app';await sendBotAction(sql,chatId,tgId,action);return {ok:true};}
   if(text&&!text.startsWith('/')&&await startParsedBotListing(sql,chatId,tgId,text))return {ok:true};
   await telegramSend(chatId,'E\'lon matnini yuboring yoki bosh menyudan foydalaning. Masalan: Namangan → Boku, yong\'oq, 22 tonna, 1 ta tent, 4800 USD.',listingBotMenuMarkup());return {ok:true};
 }catch(e){await sql`DELETE FROM telegram_updates WHERE update_id=${updateId}`;throw e;}
}

const routeCache=new Map<string,{until:number;bytes:number;routes:RoadRoute[]}>();
let routeCacheBytes=0;
const roundedPoints=(points:Point[])=>points.map(([lng,lat])=>[+lng.toFixed(5),+lat.toFixed(5)]);
const roadFingerprint=(route:Point[],points:Point[])=>digest(JSON.stringify([route,roundedPoints(points)]));
function roadSignature(payload:string){
 const secret=process.env.ROUTING_SIGNING_SECRET||process.env.DATABASE_URL;
 if(!secret)fail(503,'Marshrutni tasdiqlash uchun server sozlamasi yetishmaydi.');
 return createHmac('sha256',secret!).update('elogistika-road-v1:'+payload).digest('base64url');
}
function signRoad(route:RoadRoute,points:Point[],userId:string){
 const payload=Buffer.from(JSON.stringify({hash:roadFingerprint(route.route,points),km:route.distance_km,userId,until:Date.now()+3600000})).toString('base64url');
 return payload+'.'+roadSignature(payload);
}
function verifyRoad(token:string,geometry:Point[],points:Point[],userId:string){
 const [payload,signature,extra]=token.split('.');
 if(!payload||!signature||extra||!safeEqualText(signature,roadSignature(payload)))fail(400,'Marshrut tasdig‘i noto‘g‘ri. Yo‘lni qayta hisoblang.');
 const data=z.object({hash:z.string(),km:z.number().positive().max(10000),userId:z.string(),until:z.number()}).parse(JSON.parse(Buffer.from(payload,'base64url').toString()));
 if(data.userId!==userId||data.hash!==roadFingerprint(geometry,points))fail(400,'Marshrut yoki nuqtalar o‘zgargan. Yo‘lni qayta hisoblang.');
 if(data.until<Date.now())fail(400,'Marshrut tasdig‘i eskirgan. Birinchi qadamda yo‘lni qayta hisoblang.');
 return data.km;
}
async function osrmRoutes(points:Point[]):Promise<RoadRoute[]>{
 const base=(process.env.ROUTING_BASE_URL||'https://router.project-osrm.org').replace(/\/+$/,'');
 const key=base+JSON.stringify(roundedPoints(points));
 const cached=routeCache.get(key);
 if(cached&&cached.until>Date.now())return cached.routes;
 if(cached){routeCache.delete(key);routeCacheBytes-=cached.bytes;}
 const coordinates=roundedPoints(points).map(point=>point.join(',')).join(';');
 const url=new URL(base+'/route/v1/driving/'+coordinates);
 if(url.protocol!=='https:')fail(503,'ROUTING_BASE_URL HTTPS manzil bo‘lishi kerak.');
 url.search=new URLSearchParams({alternatives:points.length===2?'3':'false',steps:'false',overview:'full',geometries:'geojson',radiuses:points.map(()=>'1000').join(';')}).toString();
 let response:Response;
 try{response=await fetch(url,{signal:AbortSignal.timeout(18000),redirect:'error'});}
 catch{ return fail(502,'Marshrut xizmati javob bermadi. Birozdan so‘ng qayta hisoblang.'); }
 if(response.status===429||response.status>=500)fail(502,'Marshrut xizmati vaqtincha band. Birozdan so‘ng qayta urinib ko‘ring.','ROUTING_UNAVAILABLE');
 if(!response.body)fail(502,'Marshrut xizmati bo‘sh javob qaytardi.');
 const reader=response.body!.getReader(),chunks:Uint8Array[]=[];let total=0;
 try{
  while(true){
   const {done,value}=await reader.read();if(done)break;
   total+=value.byteLength;
   if(total>4*1024*1024){await reader.cancel();fail(502,'Marshrut javobi juda katta. Oraliq nuqtalarni kamaytiring.');}
   chunks.push(value);
  }
 }catch(error){if(error instanceof HttpError)throw error;return fail(502,'Marshrut javobi uzildi. Qayta hisoblang.');}
 let data:any;
 try{data=JSON.parse(Buffer.concat(chunks).toString());}
 catch{return fail(502,'Marshrut xizmati javobi o‘qilmadi.');}
 if(!response.ok||!data||data.code!=='Ok'||!Array.isArray(data.routes)){
  console.warn('OSRM route rejected',{status:response.status,providerCode:String(data?.code||'INVALID_RESPONSE').slice(0,60),pointCount:points.length});
  if(data?.code==='NoSegment')fail(422,'Nuqtalardan biri avtomobil yo‘lidan uzoqda. Uni yo‘l ustiga ko‘chiring.','ROUTE_POINT_OFF_ROAD');
  if(data?.code==='NoRoute')fail(422,'Tanlangan nuqtalarni bog‘laydigan avtomobil yo‘li topilmadi. Oxirgi qo‘shilgan nuqtani ko‘chiring yoki olib tashlang.','ROUTE_NOT_FOUND');
  fail(502,'Marshrut xizmati noto‘g‘ri javob qaytardi. Qayta urinib ko‘ring.','ROUTING_INVALID_RESPONSE');
 }
 const routes:RoadRoute[]=[],seen=new Set<string>();
 for(const item of data.routes.slice(0,3)){
  if(!Number.isFinite(item.distance)||item.distance<100||item.distance>10000000)continue;
  try{
   const road=roadRoute(item.geometry?.coordinates,points);
   const id=digest(JSON.stringify(road.route)).slice(0,20);
   const km=Math.round(item.distance/100)/10;
   if(seen.has(String(km)))continue;
   seen.add(String(km));
   routes.push({...road,route_id:id,distance_km:km,duration_seconds:Number.isFinite(item.duration)?item.duration:undefined});
  }catch(error){
   console.warn('OSRM geometry rejected',{pointCount:points.length,geometryPoints:item.geometry?.coordinates?.length,
    reason:error instanceof z.ZodError?'Geometry outside supported bounds or size':error instanceof Error?error.message.slice(0,250):'Invalid geometry'});
  }
 }
 if(!routes.length)fail(502,'Marshrut xizmati yo‘l chizig‘ini to‘liq qaytarmadi. Qayta hisoblang; takrorlansa oxirgi yo‘nalish nuqtasini ko‘chiring.','ROUTING_INVALID_GEOMETRY');
 const bytes=Buffer.byteLength(JSON.stringify(routes));
 const replaced=routeCache.get(key);
 if(replaced){routeCacheBytes-=replaced.bytes;routeCache.delete(key);}
 while(routeCache.size&&(routeCache.size>=200||routeCacheBytes+bytes>16*1024*1024)){
  const oldest=routeCache.keys().next().value!;
  routeCacheBytes-=routeCache.get(oldest)!.bytes;routeCache.delete(oldest);
 }
 if(bytes<=16*1024*1024){routeCache.set(key,{until:Date.now()+86400000,bytes,routes});routeCacheBytes+=bytes;}
 return routes;
}

export async function handler(req:IncomingMessage & {body?:unknown},res:ServerResponse){
 res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  const url=new URL(req.url||'/', 'http://localhost');const action=url.searchParams.get('action')||(url.pathname==='/api/dispatch-clock'?'dispatch-cron':'config');const method=req.method||'GET';
 const started=performance.now();
 const reply=(data:unknown,status=200)=>{
  const body=JSON.stringify(data),duration=Math.round(performance.now()-started);
  res.statusCode=status;res.setHeader('Server-Timing','app;dur='+duration);
  if(duration>1500||status>=500)console.warn('API request',{action,status,durationMs:duration,bytes:Buffer.byteLength(body)});
  res.end(body);
 };
 try {
  if(!['GET','POST','PATCH','DELETE'].includes(method))fail(405,'Usul qo‘llanmaydi.');
   if(action==='config'&&method==='GET')return reply({
    demo:!process.env.DATABASE_URL,telegram:!!process.env.TELEGRAM_BOT_TOKEN,
    botUsername:(process.env.TELEGRAM_BOT_USERNAME||process.env.VITE_TELEGRAM_BOT_USERNAME||'').replace(/^@/,''),
    geocoding:!!process.env.YANDEX_GEOCODER_API_KEY,testLoginEnabled:testLoginEnabled()
   });
  if(action==='listings'&&method==='GET'&&!process.env.DATABASE_URL)return reply({items:demoListings,demo:true,hasMore:false});
  const sql=database();
   if(action==='dispatch-cron'&&method==='GET'){
    const secret=process.env.CRON_SECRET;
    if(!secret||!safeEqualText(req.headers.authorization||'','Bearer '+secret))fail(401,'Ruxsat yo‘q.');
    return reply({processed:await flushDispatch(sql,telegramSend,{},100)});
   }
  if(action==='health'&&method==='GET'){
    await sql`SELECT stops,route_guides,cargo_lots,handling,private_handling FROM listings LIMIT 0`;
   await sql`SELECT user_id FROM password_resets LIMIT 0`;
    await sql`SELECT quote,amendment,terms_revision,cancellation_reason FROM bookings LIMIT 0`;
    await sql`SELECT user_id,vehicle,route_alert,notify_trips FROM logistics_preferences LIMIT 0`;
    await sql`SELECT id FROM trip_notifications LIMIT 0`;
   return reply({ok:true});
  }
  if(action==='telegram-webhook'&&method==='POST')return reply(await webhook(req,sql,await readBody(req)));
  if(action==='tracking-update'&&method==='POST'){
   if(!req.headers['content-type']?.startsWith('application/json'))fail(415,'JSON talab qilinadi.');
   const b=z.object({token:z.string().min(32).max(256),point:pointSchema,recorded_at:z.iso.datetime({offset:true}).optional(),speed:z.number().min(0).max(100).optional(),heading:z.number().min(0).max(360).optional(),accuracy:z.number().min(0).max(500).optional()}).parse(await readBody(req));
   const recorded=b.recorded_at||new Date().toISOString();
   const sessions=await sql`UPDATE driver_tracking_sessions s SET last_point=${JSON.stringify(b.point)}::jsonb,last_at=${recorded},last_speed=${b.speed??null},last_heading=${b.heading??null}
    FROM listings l WHERE s.token_hash=${digest(b.token)} AND s.status='active' AND l.id=s.truck_listing_id AND l.status='active' AND l.expires_at>now()
    RETURNING s.id,s.truck_listing_id`;
   if(!sessions.length)fail(401,'Kuzatuv seansi tugagan yoki noto\'g\'ri.');
   await sql.transaction([
    sql`INSERT INTO driver_location_points(session_id,recorded_at,point,speed,heading,accuracy) VALUES(${sessions[0].id},${recorded},${JSON.stringify(b.point)}::jsonb,${b.speed??null},${b.heading??null},${b.accuracy??null}) ON CONFLICT DO NOTHING`,
    sql`UPDATE listings SET position=${JSON.stringify(b.point)}::jsonb,gps_at=${recorded} WHERE id=${sessions[0].truck_listing_id}`
   ]);
   return reply({ok:true});
  }
  if(method!=='GET'){
   const origin=req.headers.origin;const expected=process.env.APP_URL??fail(503,'APP_URL sozlanmagan.');
   if(origin!==new URL(expected).origin)fail(403,'So‘rov manbasi ruxsat etilmagan.');
   if(!req.headers['content-type']?.startsWith('application/json'))fail(415,'JSON talab qilinadi.');
  }
   if(action==='auth'&&method==='POST'){
     const b=z.object({mode:z.enum(['login','register-start','register-verify','reset-start','reset-complete','telegram']),login:loginSchema.optional(),phone:phoneSchema.optional(),password:z.string().min(4).max(128).optional(),name:nameSchema.optional(),challengeId:z.uuid().optional(),code:verificationCodeSchema.optional(),initData:z.string().max(8192).optional()}).parse(await readBody(req));
   const ip=process.env.VERCEL?String(req.headers['x-vercel-forwarded-for']||req.socket.remoteAddress):String(req.socket.remoteAddress);
   await limit(sql,'auth-ip:'+digest(ip),20,900);
   if(b.mode==='telegram'){
    if(!process.env.TELEGRAM_BOT_TOKEN||!b.initData)fail(503,'Telegram kirishi sozlanmagan.');
    let tg;try{tg=validateTelegram(b.initData!,process.env.TELEGRAM_BOT_TOKEN!);}catch(e){fail(401,(e as Error).message);}
    const name=`${tg!.first_name} ${tg!.last_name||''}`.trim().slice(0,80);
     const rows=await sql`INSERT INTO users(telegram_id,telegram_username,name) VALUES(${tg!.id},${tg!.username||null},${name}) ON CONFLICT(telegram_id) DO UPDATE SET telegram_username=EXCLUDED.telegram_username RETURNING *`;return reply(await session(sql,rows[0]));
   }
    if(b.mode==='reset-start'){
     const phone=phoneSchema.parse(b.phone);await limit(sql,'reset-phone:'+digest(phone),3,900);if(!process.env.TELEGRAM_BOT_TOKEN)fail(503,'Telegram bot sozlanmagan.');
     const resetId=randomUUID(),code=String(randomInt(100000,1000000)),rows=await sql`SELECT id,telegram_id FROM users WHERE phone=${phone} AND phone_verified_at IS NOT NULL AND telegram_id IS NOT NULL AND NOT suspended`;
     if(rows[0]){await sql`UPDATE password_resets SET used_at=now() WHERE user_id=${rows[0].id} AND used_at IS NULL`;await sql`INSERT INTO password_resets(id,user_id,code_hash) VALUES(${resetId},${rows[0].id},${digest(`${resetId}:${code}`)})`;try{await telegramSend(Number(rows[0].telegram_id),`🔐 E-Logistika parolini tiklash kodi: ${code}\n\nKod 10 daqiqa amal qiladi. Agar buni siz so‘ramagan bo‘lsangiz, kodni hech kimga bermang.`);}catch(error){await sql`DELETE FROM password_resets WHERE id=${resetId}`;console.error('Password reset Telegram delivery failed',{userId:String(rows[0].id),message:(error as Error).message});}}
     return reply({resetId,expiresAt:new Date(Date.now()+10*60000).toISOString(),message:'Agar bu telefon tasdiqlangan hisobga tegishli bo‘lsa, kod Telegram botga yuborildi.'});
    }
    if(b.mode==='reset-complete'){
     const resetId=z.uuid().parse(b.challengeId),code=verificationCodeSchema.parse(b.code),next=strongPasswordSchema.parse(b.password),hash=await hashPassword(next),codeHash=digest(`${resetId}:${code}`);
     const rows=await sql`WITH valid AS (UPDATE password_resets SET used_at=now(),attempts=attempts+1 WHERE id=${resetId} AND code_hash=${codeHash} AND used_at IS NULL AND expires_at>now() AND attempts<5 RETURNING user_id),updated AS (UPDATE users u SET password_hash=${hash} FROM valid v WHERE u.id=v.user_id RETURNING u.id),revoked AS (DELETE FROM sessions s USING updated u WHERE s.user_id=u.id) SELECT id FROM updated`;
     if(!rows.length){await sql`UPDATE password_resets SET attempts=attempts+1 WHERE id=${resetId} AND used_at IS NULL`;fail(400,'Kod noto‘g‘ri, eskirgan yoki urinishlar tugagan.');}return reply({ok:true});
    }
    if(b.mode==='register-start'){
       const phone=phoneSchema.parse(b.phone),password=strongPasswordSchema.parse(b.password),name=nameSchema.parse(b.name);await limit(sql,'auth-phone:'+digest(phone),6,900);const exists=await sql`SELECT id FROM users WHERE phone=${phone}`;if(exists.length)fail(409,'Bu telefon bilan hisob mavjud. Kirish bo‘limidan foydalaning.');const username=(process.env.TELEGRAM_BOT_USERNAME||process.env.VITE_TELEGRAM_BOT_USERNAME||'').replace(/^@/,'');if(!process.env.TELEGRAM_BOT_TOKEN||!username)fail(503,'Telegram bot username yoki tokeni sozlanmagan.');const linkToken=randomBytes(24).toString('base64url'),passwordHash=await hashPassword(password);await sql`UPDATE phone_verifications SET used_at=now() WHERE phone=${phone} AND used_at IS NULL`;const rows=await sql`INSERT INTO phone_verifications(phone,name,password_hash,link_token_hash) VALUES(${phone},${name},${passwordHash},${digest(linkToken)}) RETURNING id,expires_at`;return reply({challengeId:rows[0].id,botUrl:`https://t.me/${username}?start=verify_${linkToken}`,expiresAt:rows[0].expires_at},201);
   }
    if(b.mode==='register-verify'){
      const challengeId=z.uuid().parse(b.challengeId),code=verificationCodeSchema.parse(b.code);
      const codeHash=digest(`${challengeId}:${code}`);
      const rows=await sql`
       WITH challenge AS MATERIALIZED (
        SELECT * FROM phone_verifications
        WHERE id=${challengeId} AND code_hash=${codeHash} AND telegram_id IS NOT NULL
         AND used_at IS NULL AND expires_at>now() AND code_expires_at>now() AND attempts<5
        FOR UPDATE
       ), linked AS (
        INSERT INTO users(phone,password_hash,name,telegram_id,phone_verified_at,onboarding_complete)
        SELECT phone,password_hash,name,telegram_id,now(),false FROM challenge
        ON CONFLICT(telegram_id) DO UPDATE
         SET phone=EXCLUDED.phone,password_hash=EXCLUDED.password_hash,name=EXCLUDED.name,phone_verified_at=now()
         WHERE NOT users.suspended AND users.password_hash IS NULL
          AND (users.phone='' OR users.phone=EXCLUDED.phone)
        RETURNING *
       ), consumed AS (
        UPDATE phone_verifications SET used_at=now(),attempts=attempts+1
        WHERE id=${challengeId} AND EXISTS(SELECT 1 FROM linked)
       )
       SELECT * FROM linked`;
      if(!rows.length){
       await sql`UPDATE phone_verifications SET attempts=attempts+1 WHERE id=${challengeId} AND used_at IS NULL AND attempts<5 AND expires_at>now()`;
       fail(400,'Kod noto‘g‘ri, eskirgan yoki hisob allaqachon ro‘yxatdan o‘tgan.');
      }
      return reply(await session(sql,rows[0]),201);
    }
      const credential=loginSchema.parse(b.login||b.phone),rawPassword=z.string().min(4).max(128).parse(b.password);
      if(credential.toLowerCase()===TEST_LOGIN){
       if(!testLoginEnabled())fail(403,'Sinov hisobi serverda yoqilmagan.');
       await limit(sql,'auth-test:'+digest(ip),10,900);if(!safeEqualText(rawPassword,TEST_PASSWORD))fail(401,'Login yoki parol noto‘g‘ri.');
       const passwordHash=await hashPassword(TEST_PASSWORD);
       // A stable primary key also serializes first logins on older databases.
       await sql`INSERT INTO users(id,phone,password_hash,name,role,phone_verified_at,onboarding_complete,verified,admin)
        SELECT '4550a5d8-a678-49a9-990b-d2636f5b6001'::uuid,${TEST_PHONE},${passwordHash},'Sinov foydalanuvchi','shipper',now(),true,false,false
        WHERE NOT EXISTS(SELECT 1 FROM users WHERE phone=${TEST_PHONE}) ON CONFLICT DO NOTHING`;
       const rows=await sql`UPDATE users SET password_hash=${passwordHash},phone_verified_at=coalesce(phone_verified_at,now()),onboarding_complete=true,admin=false
        WHERE id=(SELECT id FROM users WHERE phone=${TEST_PHONE} AND telegram_id IS NULL ORDER BY created_at,id LIMIT 1)
        AND NOT suspended RETURNING *`;
       if(!rows.length)fail(403,'Sinov hisobi cheklangan yoki boshqa profilga ulangan.');
       return reply(await session(sql,rows[0]));
      }
      const phone=phoneSchema.parse(credential),password=passwordSchema.parse(rawPassword);await limit(sql,'auth-phone:'+digest(phone),10,900);const rows=await sql`SELECT * FROM users WHERE phone=${phone}`;
   const stored=rows[0]?.password_hash||'00000000000000000000000000000000:'+ '00'.repeat(64);
     if(!await verifyPassword(password,stored)||!rows.length)fail(401,'Telefon yoki parol noto‘g‘ri.');if(!rows[0].phone_verified_at)fail(403,'Telefon Telegram orqali tasdiqlanmagan.');return reply(await session(sql,rows[0]));
  }
  if(action==='listings'&&method==='GET'){
   const kind=z.enum(['cargo','truck']).nullable().parse(url.searchParams.get('kind'));const from=z.string().max(100).parse(url.searchParams.get('from')||'');const to=z.string().max(100).parse(url.searchParams.get('to')||'');
    const search=String(url.searchParams.get('query')||'').trim().slice(0,120),body=String(url.searchParams.get('body')||''),payment=String(url.searchParams.get('payment')||''),chip=String(url.searchParams.get('chip')||'');
    const sort=z.enum(['new','price','price_desc','weight']).parse(url.searchParams.get('sort')||'new');
    const nearRaw=url.searchParams.get('near');const near=nearRaw?pointSchema.parse(JSON.parse(nearRaw)):null;
    const radius=z.coerce.number().min(1).max(150).parse(url.searchParams.get('radius')||30);
    const rawCursor=url.searchParams.get('cursor');
    const cursor=rawCursor?z.object({sort:z.literal(sort),value:z.number(),at:z.iso.datetime({offset:true}),id:z.uuid()}).parse(JSON.parse(Buffer.from(rawCursor,'base64url').toString('utf8'))):null;
   const maxWeight=z.coerce.number().min(0).max(100).parse(url.searchParams.get('maxWeight')||0),verified=url.searchParams.get('verified')==='true';
    const saved=url.searchParams.get('saved');let savedIds:string[]=[];
    if(saved){try{savedIds=z.array(z.uuid()).max(500).parse(JSON.parse(saved));}catch{fail(400,'Saqlangan e’lonlar filtri noto‘g‘ri.');}}
    const limitCount=z.coerce.number().int().min(1).max(100).parse(url.searchParams.get('limit')||50);
    const rows=await sql`
     SELECT l.id,l.owner_id,l.kind,l.title,l.origin,l.destination,l.pickup,l.dropoff,l.pickup position,
      l.weight,l.volume,l.length,l.free_weight,l.free_volume,l.free_length,l.body,l.vehicle,l.payment,l.price,
      l.dogruz,l.urgent,l.status,l.route_kind,l.distance_km,l.departure,l.expires_at,l.created_at,
      to_char(l.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') cursor_at,
      ordering.value sort_value,u.name owner_name,u.role owner_role,u.verified
     FROM listings l JOIN users u ON u.id=l.owner_id
     CROSS JOIN LATERAL (SELECT CASE ${sort}::text WHEN 'price' THEN CASE WHEN l.price=0 THEN -1000000001::float8 ELSE -l.price::float8 END WHEN 'price_desc' THEN l.price::float8 WHEN 'weight' THEN l.weight ELSE 0::float8 END AS value) ordering
     WHERE l.status='active' AND l.expires_at>now() AND NOT u.suspended AND (${kind}::text IS NULL OR l.kind=${kind})
      AND logistics_place_matches(l.origin,l.pickup,${from}) AND logistics_place_matches(l.destination,l.dropoff,${to})
      AND (${search}='' OR l.title ILIKE ${'%'+search+'%'} OR l.origin ILIKE ${'%'+search+'%'} OR l.destination ILIKE ${'%'+search+'%'})
 AND (${near===null} OR ST_DWithin(l.pickup_geom::geography,ST_SetSRID(ST_MakePoint(${near?.[0]??69},${near?.[1]??41}),4326)::geography,${radius*1000}))
 AND (${body}='' OR l.body=${body}) AND (${payment}='' OR l.payment=${payment})
 AND (NOT ${verified} OR u.verified)
  AND (${maxWeight}=0 OR l.kind='truck' AND l.free_weight>=${maxWeight} OR l.kind='cargo' AND l.weight<=${maxWeight})
 AND (${chip}<>'dogruz' OR l.dogruz) AND (${chip}<>'cash' OR l.payment='cash') AND (${chip}<>'urgent' OR l.urgent)
 AND (${saved}::text IS NULL OR l.id=ANY(${savedIds}::uuid[]))
  AND (${cursor!==null}=false OR (ordering.value,l.created_at,l.id)<(${cursor?.value??0}::float8,${cursor?.at??null}::timestamptz,${cursor?.id??null}::uuid))
  ORDER BY ordering.value DESC,l.created_at DESC,l.id DESC LIMIT ${limitCount+1}`;
   const hasMore=rows.length>limitCount,last=rows[limitCount-1];
   const nextCursor=hasMore?Buffer.from(JSON.stringify({sort,value:Number(last.sort_value),at:last.cursor_at,id:last.id})).toString('base64url'):null;
   if(!saved&&!search&&!cursor&&!url.searchParams.has('fresh'))res.setHeader('Vercel-CDN-Cache-Control','public, s-maxage=15, stale-while-revalidate=15');
   return reply({items:rows.slice(0,limitCount).map(({sort_value,cursor_at,...row})=>listing({...row,route:[]})),demo:false,hasMore,nextCursor});
  }
  if(action==='listing'&&method==='GET'){
   const id=uid(url.searchParams.get('id'));
   const rows=await sql`
    SELECT l.*,u.name owner_name,u.role owner_role,u.verified,
      (SELECT round(avg(r.rating),1) FROM reviews r WHERE r.target_id=u.id) rating,
      (SELECT count(*)::int FROM bookings b JOIN listings c ON c.id=b.cargo_id JOIN listings t ON t.id=b.truck_id
       WHERE b.status='delivered' AND u.id IN(c.owner_id,t.owner_id)) completed_trips,
      u.phone_verified_at IS NOT NULL phone_verified
    FROM listings l JOIN users u ON u.id=l.owner_id
    WHERE l.id=${id} AND l.status='active' AND l.expires_at>now() AND NOT u.suspended`;
   if(!rows.length)fail(404,'E’lon faol emas yoki topilmadi.');
   return reply({item:listing({...rows[0],position:rows[0].pickup,gps_at:null,plate:''})});
  }
   if(action==='admin-auth'&&method==='POST'){
    const b=z.object({username:adminUsernameSchema,password:z.string().min(8).max(128)}).parse(await readBody(req)),ip=process.env.VERCEL?String(req.headers['x-vercel-forwarded-for']||req.socket.remoteAddress):String(req.socket.remoteAddress);await limit(sql,'admin-login:'+digest(ip),8,900);
    let rows=await sql`SELECT * FROM admin_accounts WHERE username=${b.username}`;
    if(!rows.length){const envUsername=String(process.env.ADMIN_USERNAME||'').trim().toLowerCase(),envPassword=String(process.env.ADMIN_PASSWORD||'');if(!envUsername||envPassword.length<12||envPassword.length>128||!/[A-Za-z]/.test(envPassword)||!/[0-9]/.test(envPassword))fail(503,'Birinchi admin uchun Vercel’da ADMIN_USERNAME va harf hamda raqam qatnashgan, kamida 12 belgili ADMIN_PASSWORD sozlang.');if(safeEqualText(b.username,envUsername)&&safeEqualText(b.password,envPassword)){const hash=await hashPassword(envPassword),name=String(process.env.ADMIN_NAME||'Bosh administrator').trim().slice(0,80)||'Bosh administrator';rows=await sql`INSERT INTO admin_accounts(username,name,password_hash,super_admin) VALUES(${envUsername},${name},${hash},true) ON CONFLICT(username) DO UPDATE SET username=EXCLUDED.username RETURNING *`;}}
    const stored=rows[0]?.password_hash||'00000000000000000000000000000000:'+ '00'.repeat(64);if(!rows.length||rows[0].disabled||!await verifyPassword(b.password,stored))fail(401,'Admin login yoki parol noto‘g‘ri.');const s=newSession();await sql.transaction([sql`INSERT INTO admin_sessions(token_hash,admin_id) VALUES(${s.hash},${rows[0].id})`,sql`UPDATE admin_accounts SET last_login_at=now(),updated_at=now() WHERE id=${rows[0].id}`]);const admin={id:String(rows[0].id),username:String(rows[0].username),name:String(rows[0].name),super_admin:!!rows[0].super_admin};await adminAudit(sql,admin,'login','admin',admin.id);return reply({token:s.token,admin});
   }
   if(action.startsWith('admin-')){
    const admin=await adminActor(req,sql);
    if(action==='admin-dispatch-metrics'&&method==='GET'){
     const stats=await sql`
      WITH posted AS MATERIALIZED (
       SELECT id,created_at FROM listings WHERE kind='cargo' AND created_at>=now()-interval '30 days'
      ), offers AS (
       SELECT p.id,extract(epoch FROM (min(b.created_at)-p.created_at))/60 minutes,
        coalesce(bool_or(b.status IN ('loaded','delivered')),false) moved
       FROM posted p LEFT JOIN bookings b ON b.cargo_id=p.id AND b.quote IS NOT NULL
       GROUP BY p.id,p.created_at
      )
      SELECT count(*) posted,count(minutes) with_offer,count(*) FILTER(WHERE moved) moved,
       round((percentile_cont(.5) WITHIN GROUP (ORDER BY minutes))::numeric,1) first_offer_minutes FROM offers`;
     const reasons=await sql`
      SELECT coalesce(cancellation_reason,'Sabab ko‘rsatilmagan') reason,count(*) count
      FROM bookings WHERE status='cancelled' AND updated_at>=now()-interval '30 days'
      GROUP BY 1 ORDER BY 2 DESC,1 LIMIT 6`;
     return reply({metrics:stats[0],reasons});
    }
    if(action==='admin-operations'&&method==='GET'){
     const [items,queue]=await Promise.all([sql`SELECT id,booking_id,actor_id,kind,data,created_at,resolution,resolved_at FROM trip_records WHERE kind='issue' ORDER BY resolved_at NULLS FIRST,created_at DESC LIMIT 100`,sql`SELECT count(*) FILTER(WHERE attempts<5)::int pending,count(*) FILTER(WHERE attempts>=5)::int failed,min(ready_at) oldest FROM trip_notifications WHERE finished_at IS NULL`]);return reply({items,queue:queue[0]});
    }
    if(action==='admin-operations'&&method==='PATCH'){
     const b=z.object({id:z.uuid(),resolution:z.string().trim().min(10).max(1500)}).parse(await readBody(req));
     await sql.transaction([sql`UPDATE trip_records SET resolution=${b.resolution},resolved_at=now(),resolved_by=${admin.id} WHERE id=${b.id} AND kind='issue'`,adminAudit(sql,admin,'resolve','trip-issue',b.id,{resolution:b.resolution}),sql`INSERT INTO trip_notifications(recipient_id,booking_id,kind) SELECT c.owner_id,b.id,'message' FROM trip_records r JOIN bookings b ON b.id=r.booking_id JOIN listings c ON c.id=b.cargo_id WHERE r.id=${b.id} UNION SELECT t.owner_id,b.id,'message' FROM trip_records r JOIN bookings b ON b.id=r.booking_id JOIN listings t ON t.id=b.truck_id WHERE r.id=${b.id}`]);return reply({ok:true});
    }
    if(action==='admin-me'&&method==='GET')return reply({admin});
    if(action==='admin-logout'&&method==='POST'){const raw=req.headers['x-admin-token'],token=Array.isArray(raw)?raw[0]:raw!;await sql`DELETE FROM admin_sessions WHERE token_hash=${digest(token)}`;return reply({ok:true});}
    if(action==='admin-overview'&&method==='GET'){
     const [stats,recent,audit]=await Promise.all([
      sql`SELECT (SELECT count(*) FROM users) users,(SELECT count(*) FROM users WHERE NOT suspended) active_users,(SELECT count(*) FROM users WHERE created_at>=date_trunc('day',now())) new_users_today,(SELECT count(*) FROM listings) listings,(SELECT count(*) FROM listings WHERE status='active' AND expires_at>now()) active_listings,(SELECT count(*) FROM bookings) bookings,(SELECT count(*) FROM bookings WHERE status IN('accepted','loaded')) active_bookings,(SELECT count(*) FROM reports WHERE NOT resolved) open_reports`,
      sql`SELECT id,name,phone,role,verified,suspended,created_at FROM users ORDER BY created_at DESC LIMIT 8`,
      sql`SELECT a.id,a.action,a.target_type,a.target_id,a.details,a.created_at,coalesce(ad.name,'O‘chirilgan admin') admin_name FROM admin_audit a LEFT JOIN admin_accounts ad ON ad.id=a.admin_id ORDER BY a.created_at DESC LIMIT 12`
     ]);return reply({stats:stats[0],recentUsers:recent,audit});
    }
    if(action==='admin-data'&&method==='GET'){
     const section=z.enum(['users','listings','bookings','reports','audit','admins']).parse(url.searchParams.get('section')),search=String(url.searchParams.get('search')||'').trim().slice(0,80),status=String(url.searchParams.get('status')||'').slice(0,30),offset=z.coerce.number().int().min(0).max(5000).parse(url.searchParams.get('offset')||0),pattern='%'+search+'%';
     if(section==='users'){const items=await sql`SELECT u.id,u.name,u.phone,u.telegram_id,u.telegram_username,u.role,u.verified,u.suspended,u.created_at,(u.password_hash IS NOT NULL) has_password,(SELECT count(*) FROM listings l WHERE l.owner_id=u.id) listing_count FROM users u WHERE (${search}='' OR u.name ILIKE ${pattern} OR u.phone ILIKE ${pattern} OR coalesce(u.telegram_username,'') ILIKE ${pattern}) AND (${status}='' OR ${status}='active' AND NOT u.suspended OR ${status}='suspended' AND u.suspended OR ${status}='verified' AND u.verified) ORDER BY u.created_at DESC LIMIT 50 OFFSET ${offset}`;return reply({items,hasMore:items.length===50});}
     if(section==='listings'){const items=await sql`SELECT l.id,l.kind,l.title,l.origin,l.destination,l.weight,l.price,l.status,l.departure,l.expires_at,l.created_at,u.id owner_id,u.name owner_name,u.phone owner_phone FROM listings l JOIN users u ON u.id=l.owner_id WHERE (${search}='' OR l.title ILIKE ${pattern} OR l.origin ILIKE ${pattern} OR l.destination ILIKE ${pattern} OR u.name ILIKE ${pattern}) AND (${status}='' OR l.status=${status}) ORDER BY l.created_at DESC LIMIT 50 OFFSET ${offset}`;return reply({items,hasMore:items.length===50});}
     if(section==='bookings'){const items=await sql`SELECT b.id,b.status,b.created_at,b.updated_at,c.title cargo_title,t.title truck_title,c.origin,c.destination,cu.name cargo_owner_name,tu.name truck_owner_name FROM bookings b JOIN listings c ON c.id=b.cargo_id JOIN listings t ON t.id=b.truck_id JOIN users cu ON cu.id=c.owner_id JOIN users tu ON tu.id=t.owner_id WHERE (${search}='' OR c.title ILIKE ${pattern} OR t.title ILIKE ${pattern} OR cu.name ILIKE ${pattern} OR tu.name ILIKE ${pattern}) AND (${status}='' OR b.status=${status}) ORDER BY b.created_at DESC LIMIT 50 OFFSET ${offset}`;return reply({items,hasMore:items.length===50});}
     if(section==='reports'){const items=await sql`SELECT r.id,r.reason,r.resolved,r.created_at,l.id listing_id,l.title,u.name author_name,o.name owner_name FROM reports r JOIN listings l ON l.id=r.listing_id JOIN users u ON u.id=r.author_id JOIN users o ON o.id=l.owner_id WHERE (${search}='' OR r.reason ILIKE ${pattern} OR l.title ILIKE ${pattern} OR u.name ILIKE ${pattern}) AND (${status}='' OR ${status}='open' AND NOT r.resolved OR ${status}='resolved' AND r.resolved) ORDER BY r.created_at DESC LIMIT 50 OFFSET ${offset}`;return reply({items,hasMore:items.length===50});}
     if(section==='audit'){const items=await sql`SELECT a.*,coalesce(ad.name,'O‘chirilgan admin') admin_name FROM admin_audit a LEFT JOIN admin_accounts ad ON ad.id=a.admin_id WHERE (${search}='' OR a.action ILIKE ${pattern} OR a.target_type ILIKE ${pattern} OR coalesce(ad.name,'') ILIKE ${pattern}) ORDER BY a.created_at DESC LIMIT 50 OFFSET ${offset}`;return reply({items,hasMore:items.length===50});}
     if(!admin.super_admin)fail(403,'Faqat bosh administrator adminlarni boshqaradi.');const items=await sql`SELECT id,username,name,super_admin,disabled,last_login_at,created_at FROM admin_accounts ORDER BY created_at`;return reply({items,hasMore:false});
    }
    if(action==='admin-users'&&method==='PATCH'){
     const b=z.object({id:z.uuid(),operation:z.enum(['verify','suspend','revoke-sessions','reset-access']),value:z.boolean().optional()}).parse(await readBody(req));
     const changes=[];
     if(b.operation==='verify')changes.push(sql`UPDATE users SET verified=${!!b.value} WHERE id=${b.id}`);
     if(b.operation==='suspend')changes.push(sql`UPDATE users SET suspended=${!!b.value},tracking_trip=CASE WHEN ${!!b.value} THEN NULL ELSE tracking_trip END WHERE id=${b.id}`);
     if(b.operation==='reset-access')changes.push(sql`UPDATE users SET password_hash=NULL WHERE id=${b.id}`);
     if(b.operation==='revoke-sessions'||b.operation==='reset-access'||b.operation==='suspend'&&b.value)changes.push(sql`DELETE FROM sessions WHERE user_id=${b.id}`);
     await sql.transaction([...changes,adminAudit(sql,admin,b.operation,'user',b.id,{value:b.value})]);
     return reply({ok:true});
    }
    if(action==='admin-listings'&&method==='PATCH'){
     const b=z.object({id:z.uuid(),operation:z.literal('close')}).parse(await readBody(req));
     const rows=await sql`SELECT owner_id FROM listings WHERE id=${b.id}`;
     if(!rows.length)fail(404,'E’lon topilmadi.');
      await sql.transaction([sql`SELECT close_listing(${b.id},${rows[0].owner_id})`,adminAudit(sql,admin,'close','listing',b.id)]);await closeTelegramListingPosts(sql,b.id);return reply({ok:true});
    }
    if(action==='admin-bookings'&&method==='PATCH'){
     const b=z.object({id:z.uuid(),operation:z.literal('cancel')}).parse(await readBody(req));
     const rows=await sql`SELECT c.owner_id FROM bookings b JOIN listings c ON c.id=b.cargo_id WHERE b.id=${b.id}`;
     if(!rows.length)fail(404,'Reys topilmadi.');
     await sql.transaction([sql`SELECT change_booking(${b.id},${rows[0].owner_id},'cancelled',${randomUUID()})`,adminAudit(sql,admin,'cancel','booking',b.id)]);return reply({ok:true});
    }
    if(action==='admin-reports'&&method==='PATCH'){
     const b=z.object({id:z.uuid(),resolved:z.boolean()}).parse(await readBody(req));
     await sql.transaction([sql`UPDATE reports SET resolved=${b.resolved} WHERE id=${b.id}`,adminAudit(sql,admin,b.resolved?'resolve':'reopen','report',b.id)]);
     return reply({ok:true});
    }
    if(action==='admin-bot'&&method==='POST'){telegramSetup=null;const configured=await configureTelegramBot(),info=await telegramCall<{url:string;pending_update_count:number;last_error_message?:string}>('getWebhookInfo',{});await adminAudit(sql,admin,'configure','telegram');return reply({ok:true,...configured,pending:info.pending_update_count,lastError:info.last_error_message||null});}
     if(action==='admin-telegram-destinations'&&method==='GET'){
      const items=await sql`SELECT kind,chat_id::text,title,username,enabled,is_forum,settings,last_error,last_posted_at,updated_at FROM telegram_destinations ORDER BY kind`;
      return reply({items});
     }
     if(action==='admin-telegram-destinations'&&method==='POST'){
      const b=z.object({kind:z.enum(['channel','group']),chat:z.string().trim().regex(/^(?:@[A-Za-z0-9_]{5,32}|-?\d{5,20})$/),enabled:z.boolean().default(true),topics:z.boolean().default(true),auto_close:z.boolean().default(true)}).parse(await readBody(req));
      const chat=await telegramCall<{id:number;type:string;title?:string;username?:string;is_forum?:boolean}>('getChat',{chat_id:b.chat});
      if(b.kind==='channel'&&chat.type!=='channel')fail(400,'Tanlangan manzil Telegram kanal emas.');
      if(b.kind==='group'&&!['group','supergroup'].includes(chat.type))fail(400,'Tanlangan manzil Telegram guruh emas.');
      const me=await telegramCall<{id:number;username?:string}>('getMe',{}),member=await telegramCall<{status:string;can_post_messages?:boolean;can_manage_topics?:boolean}>('getChatMember',{chat_id:chat.id,user_id:me.id});
      if(!['administrator','creator'].includes(member.status))fail(400,'Botni kanal yoki guruhga administrator qilib qo‘shing.');
      if(b.kind==='channel'&&member.status==='administrator'&&member.can_post_messages===false)fail(400,'Botga kanalda xabar joylash huquqini bering.');
      if(b.kind==='group'&&chat.is_forum&&b.topics&&member.status==='administrator'&&member.can_manage_topics===false)fail(400,'Forum mavzulari uchun botga mavzularni boshqarish huquqini bering.');
      const settings={topics:b.kind==='group'&&b.topics,auto_close:b.kind==='group'&&b.auto_close,commands:b.kind==='group'};
      await sql`INSERT INTO telegram_destinations(kind,chat_id,title,username,enabled,is_forum,settings,updated_by) VALUES(${b.kind},${String(chat.id)}::bigint,${chat.title||chat.username||b.chat},${chat.username||null},${b.enabled},${!!chat.is_forum},${JSON.stringify(settings)}::jsonb,${admin.id}) ON CONFLICT(kind) DO UPDATE SET chat_id=EXCLUDED.chat_id,title=EXCLUDED.title,username=EXCLUDED.username,enabled=EXCLUDED.enabled,is_forum=EXCLUDED.is_forum,settings=EXCLUDED.settings,updated_by=EXCLUDED.updated_by,last_error=NULL,updated_at=now()`;
      await adminAudit(sql,admin,'connect',`telegram-${b.kind}`,String(chat.id),{title:chat.title||chat.username,is_forum:!!chat.is_forum});return reply({ok:true,chat:{id:String(chat.id),title:chat.title||chat.username||b.chat,type:chat.type,is_forum:!!chat.is_forum}});
     }
     if(action==='admin-telegram-destinations'&&method==='DELETE'){
      const b=z.object({kind:z.enum(['channel','group'])}).parse(await readBody(req));await sql.transaction([sql`DELETE FROM telegram_destinations WHERE kind=${b.kind}`,adminAudit(sql,admin,'disconnect',`telegram-${b.kind}`)]);return reply({ok:true});
     }
     if(action==='admin-telegram-test'&&method==='POST'){
      const b=z.object({kind:z.enum(['channel','group'])}).parse(await readBody(req)),rows=await sql`SELECT kind,chat_id::text,title,username,enabled,is_forum,settings FROM telegram_destinations WHERE kind=${b.kind} AND enabled` as unknown as TelegramDestination[];
      if(!rows.length)fail(404,'Avval Telegram manzilini ulang va faollashtiring.');const target=rows[0];
      await telegramCall('sendMessage',{chat_id:target.chat_id,text:`✅ <b>E-Logistika muvaffaqiyatli ulandi</b>\n\n${target.kind==='channel'?'Yangi e’lonlar shu kanalga avtomatik joylanadi.':'Guruhda /latest, /stats va /rules buyruqlari ishlaydi.'}`,parse_mode:'HTML'});await adminAudit(sql,admin,'test',`telegram-${b.kind}`,target.chat_id);return reply({ok:true});
     }
    if(action==='admin-password'&&method==='PATCH'){
     const b=z.object({current:z.string().max(128),next:strongPasswordSchema}).parse(await readBody(req));
     const rows=await sql`SELECT password_hash FROM admin_accounts WHERE id=${admin.id}`;
     if(!rows.length||!await verifyPassword(b.current,rows[0].password_hash))fail(401,'Joriy admin paroli noto‘g‘ri.');
     const hash=await hashPassword(b.next);
     await sql.transaction([
      sql`UPDATE admin_accounts SET password_hash=${hash},updated_at=now() WHERE id=${admin.id}`,
      sql`DELETE FROM admin_sessions WHERE admin_id=${admin.id}`,
      adminAudit(sql,admin,'change-password','admin',admin.id)
     ]);
     return reply({ok:true});
    }
    if(action==='admin-accounts'&&method==='POST'){
     if(!admin.super_admin)fail(403,'Faqat bosh administrator yangi admin yaratadi.');
     const b=z.object({username:adminUsernameSchema,name:nameSchema,password:strongPasswordSchema,super_admin:z.boolean().default(false)}).parse(await readBody(req));
     const hash=await hashPassword(b.password),id=randomUUID();
     await sql.transaction([
      sql`INSERT INTO admin_accounts(id,username,name,password_hash,super_admin) VALUES(${id},${b.username},${b.name},${hash},${b.super_admin})`,
      adminAudit(sql,admin,'create','admin',id,{username:b.username,super_admin:b.super_admin})
     ]);
     return reply({ok:true},201);
    }
    if(action==='admin-accounts'&&method==='PATCH'){
     if(!admin.super_admin)fail(403,'Faqat bosh administrator adminlarni boshqaradi.');
     const b=z.object({id:z.uuid(),disabled:z.boolean()}).parse(await readBody(req));
     if(b.id===admin.id)fail(400,'O‘zingizni o‘chirib qo‘ya olmaysiz.');
     await sql.transaction([
      sql`UPDATE admin_accounts SET disabled=${b.disabled},updated_at=now() WHERE id=${b.id}`,
      ...(b.disabled?[sql`DELETE FROM admin_sessions WHERE admin_id=${b.id}`]:[]),
      adminAudit(sql,admin,b.disabled?'disable':'enable','admin',b.id)
     ]);
     return reply({ok:true});
    }
   }
  const user=await actor(req,sql);
  if(action==='tracking-session'&&method==='POST'){
   const b=z.object({listing_id:z.uuid(),visibility:z.enum(['market','trip']).default('market'),booking_id:z.uuid().optional()}).parse(await readBody(req));
   const owned=await sql`SELECT id FROM listings WHERE id=${b.listing_id} AND owner_id=${user.id} AND kind='truck' AND status='active' AND expires_at>now()`;
   if(!owned.length)fail(404,'Faol transport e\'loni topilmadi.');
   if(b.visibility==='trip'){
    const allowed=await sql`SELECT id FROM bookings WHERE id=${b.booking_id||null} AND truck_id=${b.listing_id} AND status IN('accepted','loaded')`;
    if(!allowed.length)fail(400,'Aniq kuzatuv faqat tasdiqlangan reysda yoqiladi.');
   }
   const token=randomBytes(32).toString('base64url'),sessionId=randomUUID();
   await sql.transaction([
    sql`UPDATE driver_tracking_sessions SET status='stopped',ended_at=now() WHERE user_id=${user.id} AND truck_listing_id=${b.listing_id} AND status='active'`,
    sql`INSERT INTO driver_tracking_sessions(id,user_id,truck_listing_id,booking_id,token_hash,visibility) VALUES(${sessionId},${user.id},${b.listing_id},${b.booking_id||null},${digest(token)},${b.visibility})`,
    sql`UPDATE users SET tracking_trip=${b.listing_id} WHERE id=${user.id}`
   ]);
   return reply({token,listing_id:b.listing_id,upload_url:`${String(process.env.APP_URL).replace(/\/$/,'')}/api?action=tracking-update`,visibility:b.visibility},201);
  }
  if(action==='tracking-session'&&method==='DELETE'){
   const b=z.object({listing_id:z.uuid()}).parse(await readBody(req));
   await sql.transaction([
    sql`UPDATE driver_tracking_sessions SET status='stopped',ended_at=now() WHERE user_id=${user.id} AND truck_listing_id=${b.listing_id} AND status='active'`,
    sql`UPDATE users SET tracking_trip=NULL WHERE id=${user.id} AND tracking_trip=${b.listing_id}`
   ]);
   return reply({ok:true});
  }
  if(action==='driver-map'&&method==='GET'){
   const rows=await sql`SELECT l.*,u.name owner_name,u.role owner_role,u.verified,
    jsonb_build_array(round((s.last_point->>0)::numeric,2),round((s.last_point->>1)::numeric,2)) position,s.last_at gps_at,s.last_heading heading
    FROM driver_tracking_sessions s JOIN listings l ON l.id=s.truck_listing_id JOIN users u ON u.id=s.user_id
    WHERE s.status='active' AND s.visibility='market' AND s.last_at>now()-interval '10 minutes' AND l.status='active' AND l.expires_at>now() AND NOT u.suspended
    ORDER BY s.last_at DESC LIMIT 500`;
   return reply({items:rows.map(listing)});
  }
  if(action==='trip-track'&&method==='GET'){
   const id=uid(url.searchParams.get('id'));
   const sessions=await sql`SELECT s.id,s.last_point position,s.last_at gps_at,s.last_speed speed,s.last_heading heading
    FROM driver_tracking_sessions s JOIN listings t ON t.id=s.truck_listing_id
     WHERE s.truck_listing_id=${id} AND s.status='active' AND (t.owner_id=${user.id} OR EXISTS(
     SELECT 1 FROM bookings b JOIN listings c ON c.id=b.cargo_id WHERE b.truck_id=t.id AND b.status IN('accepted','loaded') AND c.owner_id=${user.id}))`;
   if(!sessions.length)return reply({location:null,route:[]});
   const points=await sql`SELECT point,recorded_at,speed,heading FROM driver_location_points WHERE session_id=${sessions[0].id} AND recorded_at>now()-interval '24 hours' ORDER BY recorded_at ASC LIMIT 5000`;
   return reply({location:sessions[0],route:points});
  }
  if(['assets','questions','trip-records','vehicle-calendar'].includes(action)){
   if(method!=='GET')await limit(sql,'workflow:'+user.id,30,60);
   const result=await workflowRequest(sql,action,method,url,user,max=>readBody(req,max),fail);
   if(result){if(method!=='GET')await flushDispatch(sql,telegramSend);return reply(result);}
  }
  if(action==='trip-document'&&method==='GET'){
   const id=uid(url.searchParams.get('id'));
   const rows=await sql`SELECT r.data->>'photo' photo FROM trip_records r JOIN bookings b ON b.id=r.booking_id JOIN listings c ON c.id=b.cargo_id JOIN listings t ON t.id=b.truck_id WHERE r.id=${id} AND r.kind='document' AND ${user.id} IN(c.owner_id,t.owner_id)`;
   if(!rows.length)fail(404,'Hujjat topilmadi.');return reply(rows[0]);
  }
  if(action==='partner-invite'&&method==='POST'){
   const b=z.object({partner:z.uuid(),listing:z.uuid()}).parse(await readBody(req));await limit(sql,'invite:'+user.id,10,3600);
   const rows=await sql`INSERT INTO trip_notifications(recipient_id,listing_id,kind) SELECT ${b.partner},l.id,'question' FROM listings l WHERE l.id=${b.listing} AND l.owner_id=${user.id} AND l.status='active' AND l.expires_at>now() AND EXISTS(SELECT 1 FROM logistics_assets a WHERE a.owner_id=${user.id} AND a.kind='partner' AND a.data->>'user_id'=${b.partner}) RETURNING id`;
   if(!rows.length)fail(404,'Faol e’lon yoki saqlangan hamkor topilmadi.');await flushDispatch(sql,telegramSend,{listing:b.listing});return reply({ok:true});
  }
  if(action==='routes'&&method==='POST'){
   const {points}=z.object({points:z.array(pointSchema).min(2).max(32)}).parse(await readBody(req));
   await limit(sql,'routes:'+user.id,30,60);
   const routes=await osrmRoutes(points);
   return reply({routes:routes.map(route=>({...route,route_token:signRoad(route,points,user.id)}))});
  }
  if(['preferences','booking-terms','trip-update','trip-card','trip-photo','trip-handover','listing-edit'].includes(action)){
   if(method!=='GET')await limit(sql,'dispatch:'+user.id,30,60);
   const result=await dispatchRequest(sql,action,method,url,user,max=>readBody(req,max),telegramSend,fail);
   if(result)return reply(result);
  }
  if(method!=='GET')await limit(sql,'write:'+user.id,60,60);
  if(action==='me'&&method==='GET')return reply({user});
  if(action==='logout'&&method==='POST'){await sql`DELETE FROM sessions WHERE token_hash=${digest(req.headers.authorization!.slice(7))}`;return reply({ok:true});}
  if(action==='profile'&&method==='PATCH'){
    const b=profileSchema.parse(await readBody(req));const current=await sql`SELECT phone_verified_at FROM users WHERE id=${user.id}`;if(!current[0]?.phone_verified_at)fail(400,'Avval telefonni Telegram orqali tasdiqlang.');const rows=await sql`UPDATE users SET verified=CASE WHEN name<>${b.name} OR role<>${b.role} THEN false ELSE verified END,name=${b.name},role=${b.role},onboarding_complete=true WHERE id=${user.id} RETURNING *`;return reply({user:publicUser(rows[0])});
  }
   if(action==='password'&&method==='POST'){
     if(!user.phone_verified||!user.onboarding_complete)fail(400,'Avval Telegram ro‘yxatdan o‘tishini yakunlang.');const b=z.object({next:strongPasswordSchema}).parse(await readBody(req)),hash=await hashPassword(b.next);const rows=await sql`UPDATE users SET password_hash=${hash} WHERE id=${user.id} AND password_hash IS NULL RETURNING *`;if(!rows.length)fail(409,'Bu hisobda parol allaqachon o‘rnatilgan.');return reply({user:publicUser(rows[0])});
   }
   if(action==='password'&&method==='PATCH'){
     const b=z.object({current:z.string().max(128),next:strongPasswordSchema}).parse(await readBody(req));const rows=await sql`SELECT password_hash FROM users WHERE id=${user.id}`;if(!rows[0].password_hash||!await verifyPassword(b.current,rows[0].password_hash))fail(401,'Joriy parol noto‘g‘ri.');const hash=await hashPassword(b.next);await sql.transaction([sql`UPDATE users SET password_hash=${hash} WHERE id=${user.id}`,sql`DELETE FROM sessions WHERE user_id=${user.id}`]);return reply({ok:true});
  }
  if(action==='geocode'&&method==='GET'){
   await limit(sql,'geocode:'+user.id,40,60);
   const query=z.string().trim().min(2).max(200).parse(url.searchParams.get('q'));
   const key=process.env.YANDEX_GEOCODER_API_KEY;
   if(!key)fail(503,'Manzil qidiruvi sozlanmagan. Xaritadan nuqtani tanlang.');
    const params=new URLSearchParams({apikey:key!,geocode:query,format:'json',results:'7',lang:'ru_RU',bbox:'-15,15~145,76',rspn:'1'});
   const response=await fetch('https://geocode-maps.yandex.ru/1.x/?'+params,{signal:AbortSignal.timeout(8000)});
   if(!response.ok)fail(502,'Manzil qidiruvi vaqtincha ishlamayapti.');
   const data=await response.json();
   const entries=data.response?.GeoObjectCollection?.featureMember;
   const items=(Array.isArray(entries)?entries:[]).flatMap((entry:any)=>{const geo=entry?.GeoObject,point=pointSchema.safeParse(String(geo?.Point?.pos||'').trim().split(/\s+/).map(Number)),label=String(geo?.metaDataProperty?.GeocoderMetaData?.text||'').trim().slice(0,100);return point.success&&label.length>=2?[{label,point:point.data,note:''}]:[];});
   return reply({items});
  }
  if(action==='mine'&&method==='GET'){
   const rows=await sql`SELECT l.*,u.name owner_name,u.role owner_role,u.verified FROM listings l JOIN users u ON u.id=l.owner_id WHERE l.owner_id=${user.id} ORDER BY l.created_at DESC LIMIT 200`;return reply({items:rows.map(ownListing)});
  }
  if(action==='listings'&&method==='POST'||action==='listing-replace'&&method==='PATCH'){
     if(!user.phone_verified||!user.onboarding_complete)fail(400,'Avval Telegram orqali telefonni tasdiqlab, profilingizni yakunlang.');
     const payload=await readBody(req,2_700_000),b=listingSchema.parse(payload);
     const {handling,private_handling}=z.object({handling:handlingSchema.default({}),private_handling:privateHandlingSchema.default({})}).parse(payload);
   if(b.kind==='truck'&&user.role==='shipper'||b.kind==='cargo'&&user.role==='driver')fail(403,'Profil rolini moslang: yuk egasi yuk, haydovchi transport, dispetcher ikkalasini joylaydi.');
   const existing=await sql`SELECT * FROM listings WHERE id=${b.id}`;if(action==='listings'&&existing.length){if(existing[0].owner_id!==user.id)fail(409,'E’lon identifikatori band.');return reply({item:listing(existing[0])});}
   if(b.stops?.some(s=>s.confirmed===false))fail(400,'Manzillarni xaritada tasdiqlang.');
   const when=new Date(b.departure).getTime();if(when<Date.now()-3600000||when>Date.now()+30*86400000)fail(400,'Jo‘nash vaqti hozirdan keyingi 30 kun ichida bo‘lsin.');
    if(handling.pickup_until&&Date.parse(handling.pickup_until)<when)fail(400,'Ortish oynasining oxiri jo‘nash vaqtidan oldin bo‘lmasin.');
    if(handling.drop_from&&Date.parse(handling.drop_from)<when)fail(400,'Tushirish vaqti jo‘nash vaqtidan oldin bo‘lmasin.');
     const r=b.route_geometry?(()=>{try{return roadRoute(b.route_geometry,listingRoutePoints(b));}catch(error){return fail(400,error instanceof Error?error.message:"Marshrut noto'g'ri.");}})():drawnRoute(listingRoutePoints(b));
    const {route_token}=z.object({route_token:z.string().max(2000).optional()}).parse(payload);
    if(route_token&&b.route_geometry)r.distance_km=verifyRoad(route_token,r.route,listingRoutePoints(b),user.id);
    const photos=z.object({photos:z.array(photoSchema).max(3).default([])}).parse(payload).photos;
    const expiry=new Date(when+48*3600000).toISOString();
    if(action==='listing-replace'){
     const revision=z.object({revision:z.number().int().min(0)}).parse(payload).revision;
     const rows=await sql`SELECT replace_logistics_listing(${b.id},${user.id},${revision},${JSON.stringify({...b,route:r.route,route_kind:r.route_kind,distance_km:r.distance_km,handling,private_handling,photos})}::jsonb) item`;
     await sql`UPDATE listings SET price_currency=${b.price_currency},price_label=${b.price_label},vehicle_count=${b.vehicle_count},weight_scope=${b.weight_scope},requirements=${JSON.stringify(b.requirements)}::jsonb,source_text=${b.source_text} WHERE id=${b.id} AND owner_id=${user.id}`;
     await refreshTelegramListingPosts(sql,b.id);return reply({item:ownListing(rows[0].item as Record<string,unknown>)});
    }
   const rows=await sql`INSERT INTO listings(id,owner_id,kind,title,origin,destination,pickup,dropoff,position,stops,route_guides,cargo_lots,route,route_kind,distance_km,weight,volume,length,free_weight,free_volume,free_length,body,vehicle,payment,payment_term,price,price_currency,price_label,vehicle_count,weight_scope,requirements,source_text,departure,expires_at,dogruz,urgent,description,plate,loading,temp_min,temp_max,handling,private_handling,photos) VALUES(${b.id},${user.id},${b.kind},${b.title},${b.origin},${b.destination},${JSON.stringify(b.pickup)}::jsonb,${JSON.stringify(b.dropoff)}::jsonb,${JSON.stringify(b.pickup)}::jsonb,${JSON.stringify(b.stops||[{label:b.origin,point:b.pickup,note:''},{label:b.destination,point:b.dropoff,note:''}])}::jsonb,${JSON.stringify(b.route_guides||[])}::jsonb,${JSON.stringify(b.kind==='cargo'?listingLots(b):[])}::jsonb,${JSON.stringify(r.route)}::jsonb,${r.route_kind},${r.distance_km},${b.weight},${b.volume},${b.length},${b.weight},${b.volume},${b.length},${b.body},${b.vehicle},${b.payment},${b.payment_term},${b.price},${b.price_currency},${b.price_label},${b.vehicle_count},${b.weight_scope},${JSON.stringify(b.requirements)}::jsonb,${b.source_text},${b.departure},${expiry},${b.dogruz},${b.urgent},${b.description},${b.plate},${b.loading},${b.temp_min},${b.temp_max},${JSON.stringify(handling)}::jsonb,${JSON.stringify(private_handling)}::jsonb,${JSON.stringify(photos)}::jsonb) ON CONFLICT(id) DO NOTHING RETURNING *`;
    if(!rows.length)fail(409,'E’lon allaqachon yozilgan. Ro‘yxatni yangilang.');
    await Promise.allSettled([flushDispatch(sql,telegramSend,{listing:b.id}),publishTelegramListing(sql,b.id)]);
    return reply({item:ownListing(rows[0])},201);
  }
   if(action==='close'&&method==='POST'){const b=z.object({id:z.uuid()}).parse(await readBody(req));await sql`SELECT close_listing(${b.id},${user.id})`;await closeTelegramListingPosts(sql,b.id);return reply({ok:true});}
   if(action==='telegram-contact'&&method==='POST'){
    await limit(sql,'telegram-contact:'+user.id,20,3600);const body=z.object({id:z.uuid()}).parse(await readBody(req));
    return reply(await createContactRequest(sql,body.id,user.id),201);
   }
  if(action==='contact'&&method==='GET'){
   await limit(sql,'contact:'+user.id,40,3600);
   const id=uid(url.searchParams.get('id'));
   const rows=await sql`SELECT u.phone,u.name FROM listings l JOIN users u ON u.id=l.owner_id
    WHERE l.id=${id} AND NOT u.suspended AND (l.owner_id=${user.id} OR EXISTS(
     SELECT 1 FROM bookings b JOIN listings c ON c.id=b.cargo_id JOIN listings t ON t.id=b.truck_id
     WHERE b.status IN ('accepted','loaded','delivered') AND l.id IN(c.id,t.id) AND ${user.id} IN(c.owner_id,t.owner_id)))`;
   if(!rows.length)fail(403,'Telefon raqami reys tasdiqlangach ochiladi. Avval taklif yuboring.');
   return reply(rows[0]);
  }
  if(action==='trip-position'&&method==='GET'){
   const id=uid(url.searchParams.get('id'));
   const rows=await sql`
    SELECT t.position,t.gps_at FROM listings t JOIN users u ON u.id=t.owner_id
    WHERE t.id=${id} AND t.kind='truck' AND t.status='active' AND t.expires_at>now()
     AND NOT u.suspended AND u.tracking_trip=t.id AND t.gps_at IS NOT NULL
     AND (t.owner_id=${user.id} OR EXISTS(
      SELECT 1 FROM bookings b JOIN listings c ON c.id=b.cargo_id
      WHERE b.truck_id=t.id AND b.status IN ('accepted','loaded') AND c.owner_id=${user.id}
     ))`;
   return reply({location:rows[0]??null});
  }
  if(action==='relevant'&&method==='GET'){
   const id=uid(url.searchParams.get('id')),radius=z.coerce.number().min(1).max(100).parse(url.searchParams.get('radius')||15);
   const source=await sql`SELECT id,kind FROM listings WHERE id=${id} AND owner_id=${user.id} AND status='active' AND expires_at>now()`;
   if(!source.length)fail(404,'O‘zingizning faol e’loningizni tanlang.');
   const rows=await sql`SELECT to_jsonb(c)||jsonb_build_object('owner_name',cu.name,'owner_role',cu.role,'verified',cu.verified) cargo,
    to_jsonb(t)||jsonb_build_object('owner_name',tu.name,'owner_role',tu.role,'verified',tu.verified) truck
    FROM listings c JOIN listings t ON c.kind='cargo' AND t.kind='truck'
    JOIN users cu ON cu.id=c.owner_id JOIN users tu ON tu.id=t.owner_id
    WHERE (c.id=${id} OR t.id=${id}) AND c.owner_id<>t.owner_id AND NOT cu.suspended AND NOT tu.suspended
    AND c.status='active' AND t.status='active' AND c.expires_at>now() AND t.expires_at>now() AND c.body=t.body
    AND c.departure<=coalesce((t.handling->>'pickup_until')::timestamptz,t.departure+interval '24 hours')
    AND t.departure<=coalesce((c.handling->>'pickup_until')::timestamptz,c.departure+interval '24 hours')
    AND ST_DWithin(c.pickup_geom::geography,t.route_geom::geography,${radius*1000})
    AND ST_DWithin(c.dropoff_geom::geography,t.route_geom::geography,${radius*1000})
    AND NOT EXISTS(SELECT 1 FROM bookings b JOIN listings other ON other.id=b.cargo_id WHERE b.truck_id=t.id AND b.status IN('accepted','loaded') AND (NOT t.dogruz OR NOT c.dogruz OR NOT other.dogruz))
    AND cargo_route_compatible(c.id,t.id) AND route_capacity_available(c.id,t.id)
    ORDER BY c.created_at DESC,t.created_at DESC LIMIT 100`;
   const items=rows.flatMap(row=>{const c=listing(row.cargo as Record<string,unknown>),t=listing(row.truck as Record<string,unknown>),match=matchCargo(t,c,radius,true);if(!match)return [];const item=source[0].kind==='cargo'?t:c;return [{item:{...item,position:item.pickup,gps_at:undefined,plate:'',route:[]},detour:match.detour,reason:'Yo‘nalish, vaqt, kuzov va kerakli segmentdagi sig‘im mos'}];});
   return reply({items});
  }
  if(action==='matches'&&method==='GET'){
   const id=uid(url.searchParams.get('id'));const ts=await sql`SELECT * FROM listings WHERE id=${id} AND kind='truck' AND (status='active' AND expires_at>now() OR EXISTS(SELECT 1 FROM bookings live WHERE live.truck_id=listings.id AND live.status IN('accepted','loaded'))) AND EXISTS(SELECT 1 FROM users WHERE users.id=listings.owner_id AND NOT suspended)`;if(!ts.length)fail(404,'Reys topilmadi.');const truck=listing(ts[0]);
   const rows=await sql`
    WITH truck AS MATERIALIZED (
     SELECT id,owner_id,weight,volume,length,body,loading,payment,dogruz,departure,route_geom,handling FROM listings WHERE id=${id}
    ), existing_load AS MATERIALIZED (
     SELECT i.* FROM truck t CROSS JOIN LATERAL truck_load_intervals(t.id) i
    ), candidates AS MATERIALIZED (
     SELECT c.id FROM listings c CROSS JOIN truck t JOIN users u ON u.id=c.owner_id
     WHERE c.kind='cargo' AND c.status='active' AND c.expires_at>now() AND NOT u.suspended AND c.owner_id<>t.owner_id
      AND c.body=t.body
      AND (c.loading=t.loading OR c.handling @> '{"flexible_loading":true}')
      AND (c.payment=t.payment OR c.handling @> '{"flexible_payment":true}' OR t.handling @> '{"flexible_payment":true}')
      AND c.departure<=coalesce((t.handling->>'pickup_until')::timestamptz,t.departure+interval '24 hours')
      AND t.departure<=coalesce((c.handling->>'pickup_until')::timestamptz,c.departure+interval '24 hours')
      AND NOT EXISTS(SELECT 1 FROM bookings r JOIN listings other ON other.id=r.cargo_id
       WHERE r.truck_id=t.id AND r.status IN ('accepted','loaded') AND (NOT t.dogruz OR NOT c.dogruz OR NOT other.dogruz))
      AND ST_DWithin(c.pickup_geom::geography,t.route_geom::geography,15000)
      AND ST_DWithin(c.dropoff_geom::geography,t.route_geom::geography,15000)
    )
    SELECT c.id,c.owner_id,c.kind,c.title,c.origin,c.destination,c.pickup,c.dropoff,c.pickup position,c.handling,
     c.stops,c.route_kind,c.weight,c.volume,c.length,c.free_weight,c.free_volume,c.free_length,
     c.body,c.loading,c.payment,c.price,c.dogruz,c.status,c.departure,c.expires_at,c.temp_min,c.temp_max,
     u.name owner_name,u.role owner_role,u.verified
    FROM candidates k JOIN listings c ON c.id=k.id JOIN users u ON u.id=c.owner_id CROSS JOIN truck t
    WHERE cargo_route_compatible(c.id,t.id)
     AND NOT EXISTS (
      WITH load AS MATERIALIZED (
       SELECT * FROM existing_load UNION ALL SELECT * FROM cargo_intervals(c.id,t.id)
      )
      SELECT 1 FROM (SELECT DISTINCT a FROM load) p CROSS JOIN LATERAL (
       SELECT sum(weight) weight,sum(volume) volume,sum(length) length FROM load WHERE a<=p.a AND b>p.a
      ) peak
      WHERE peak.weight>t.weight+.000001 OR peak.volume>t.volume+.000001 OR peak.length>t.length+.000001
     )
    ORDER BY c.created_at DESC,c.id DESC LIMIT 200`;
   const items=rows.map(listing).map(c=>matchCargo(truck,c,15,true)).filter((m):m is NonNullable<typeof m>=>!!m).sort((a,b)=>b.cargo.price/Math.max(b.detour,1)-a.cargo.price/Math.max(a.detour,1));
   const back=await sql`SELECT c.*,u.name owner_name,u.role owner_role,u.verified FROM listings c JOIN users u ON u.id=c.owner_id JOIN listings t ON t.id=${id} WHERE c.kind='cargo' AND c.status='active' AND c.expires_at>now() AND NOT u.suspended AND c.owner_id<>t.owner_id AND c.body=t.body AND c.payment=t.payment AND c.weight<=t.weight AND c.volume<=t.volume AND c.length<=t.length AND c.departure>=t.departure AND ST_DWithin(c.pickup_geom::geography,t.dropoff_geom::geography,30000) AND ST_DWithin(c.dropoff_geom::geography,t.pickup_geom::geography,50000) LIMIT 10`;
   const summary=(item:Listing)=>({...item,route:[],position:item.pickup,gps_at:undefined,plate:''});
   return reply({items:items.slice(0,20).map(match=>({...match,cargo:summary(match.cargo)})),backhaul:back.map(listing).map(summary)});
  }
  if(action==='bookings'&&method==='GET'){
   const rows=await sql`SELECT b.*,c.owner_id cargo_owner,t.owner_id truck_owner,c.title cargo_title,c.origin,c.destination,coalesce((b.quote->>'price')::int,c.price) price,jsonb_array_length(c.cargo_lots) cargo_lot_count,t.title truck_title,EXISTS(SELECT 1 FROM reviews r WHERE r.booking_id=b.id AND r.author_id=${user.id}) reviewed FROM bookings b JOIN listings c ON c.id=b.cargo_id JOIN listings t ON t.id=b.truck_id WHERE ${user.id} IN(c.owner_id,t.owner_id) ORDER BY b.created_at DESC LIMIT 200`;return reply({items:rows});
  }
  if(action==='bookings'&&method==='POST'){
   const b=z.object({id:z.uuid(),cargo_id:z.uuid(),truck_id:z.uuid(),terms:quoteSchema}).parse(await readBody(req));
   const terms=validateTripQuote(b.terms,fail);
   const rows=await sql`SELECT create_dispatch_offer(${b.id},${user.id},${b.cargo_id},${b.truck_id},${JSON.stringify(terms)}::jsonb) item`;
   await flushDispatch(sql,telegramSend,{booking:b.id});
   return reply(rows[0],201);
  }
  if(action==='bookings'&&method==='PATCH'){
   const b=z.object({id:z.uuid(),status:z.enum(['accepted','loaded','delivered','cancelled']),event_id:z.uuid(),revision:z.number().int().min(0).default(0),
    reason:z.string().trim().max(200).default('')}).parse(await readBody(req));
   const rows=b.status==='accepted'
    ?await sql`SELECT accept_dispatch_offer(${b.id},${user.id},${b.event_id},${b.revision}) item`
    :b.status==='cancelled'
    ?await sql`SELECT cancel_dispatch_booking(${b.id},${user.id},${b.event_id},${b.reason}) item`
    :await sql`SELECT change_booking(${b.id},${user.id},${b.status},${b.event_id}) item`;
   await flushDispatch(sql,telegramSend,{booking:b.id});
   return reply(rows[0]);
  }
  if(action==='gps'&&method==='POST'){
   const b=z.object({id:z.uuid(),point:pointSchema,recorded_at:z.iso.datetime({offset:true})}).parse(await readBody(req));const at=new Date(b.recorded_at).getTime();if(at>Date.now()+30000||at<Date.now()-6*3600000)fail(400,'GPS vaqti eskirgan.');
   const rows=await sql`UPDATE listings SET position=${JSON.stringify(b.point)}::jsonb,gps_at=${b.recorded_at},updated_at=now() WHERE id=${b.id} AND owner_id=${user.id} AND kind='truck' AND status='active' AND expires_at>now() AND EXISTS(SELECT 1 FROM users WHERE id=${user.id} AND tracking_trip=${b.id}) AND (gps_at IS NULL OR gps_at<${b.recorded_at}::timestamptz) RETURNING id`;return reply({ok:true,updated:!!rows.length});
  }
  if(action==='tracking'&&method==='POST'){
   const b=z.object({id:z.uuid().nullable()}).parse(await readBody(req));if(b.id){const rows=await sql`SELECT id FROM listings WHERE id=${b.id} AND owner_id=${user.id} AND kind='truck' AND (status='active' AND expires_at>now() OR EXISTS(SELECT 1 FROM bookings live WHERE live.truck_id=listings.id AND live.status IN('accepted','loaded')))`;if(!rows.length)fail(404,'Faol reys topilmadi.');}
   await sql`UPDATE users SET tracking_trip=${b.id} WHERE id=${user.id}`;return reply({ok:true});
  }
  if(action==='reviews'&&method==='POST'){
   const b=z.object({booking_id:z.uuid(),rating:z.number().int().min(1).max(5),comment:z.string().trim().max(1000)}).parse(await readBody(req));
   const rows=await sql`INSERT INTO reviews(booking_id,author_id,target_id,rating,comment) SELECT b.id,${user.id},CASE WHEN c.owner_id=${user.id} THEN t.owner_id ELSE c.owner_id END,${b.rating},${b.comment} FROM bookings b JOIN listings c ON c.id=b.cargo_id JOIN listings t ON t.id=b.truck_id WHERE b.id=${b.booking_id} AND b.status='delivered' AND ${user.id} IN(c.owner_id,t.owner_id) ON CONFLICT DO NOTHING RETURNING booking_id`;if(!rows.length)fail(409,'Baholash uchun yetkazilgan reys kerak yoki baho avval berilgan.');return reply({ok:true});
  }
  if(action==='reports'&&method==='POST'){
   const b=z.object({listing_id:z.uuid(),reason:z.string().trim().min(10).max(1500)}).parse(await readBody(req));await limit(sql,'reports:'+user.id,5,3600);await sql`INSERT INTO reports(author_id,listing_id,reason) VALUES(${user.id},${b.listing_id},${b.reason})`;return reply({ok:true});
  }
  fail(404,'API amali topilmadi.');
 }catch(e){
  if(e instanceof HttpError)return reply({error:e.message,...(e.code?{code:e.code}:{})},e.status);
  if(e instanceof z.ZodError)return reply({error:e.issues.map(i=>`${i.path.join('.')}: ${i.message}`).join('; ')},400);
  if(e instanceof SyntaxError)return reply({error:'JSON formati noto‘g‘ri.'},400);
  const msg=e instanceof Error?e.message:'';const known:Record<string,string>={LOTS_INCOMPLETE:'Avval barcha yuk partiyalarining topshirilishini qayd eting.',QUOTE_EXPIRED:'Taklif muddati tugagan. Yangi narx va vaqt yuboring.',PHOTO_LIMIT:'Bu reys uchun rasm limiti to‘ldi.',CAPACITY:'Tanlangan yo‘l segmentida mashina sig‘imi yetarli emas.',ROUTE:'Bekatlar mashina yo‘nalishiga yoki ularning ketma-ketligiga mos emas.',DEPARTURE:'Yuk va mashina jo‘nash vaqtlari 24 soatdan ko‘p farq qiladi.',FORBIDDEN:'Bu amal uchun ruxsat yo‘q.',CONFLICT:'Holat o‘zgargan. Ma’lumotlarni yangilang.',UNAVAILABLE:'E’lon band, yopilgan yoki muddati tugagan.',NOT_FOUND:'Ma’lumot topilmadi.',INCOMPATIBLE:'Kuzov, yuklash usuli, harorat yoki to‘lov shakli mos emas.',ACTIVE_BOOKING:'Avval faol buyurtmalarni yakunlang yoki bekor qiling.'};
  const dbCode=String((e as {code?:string}).code||'');
  const key=dbCode==='P0001'&&Object.hasOwn(known,msg.trim())?msg.trim():undefined;
  if(key)return reply({error:known[key]},409);
  if(dbCode==='42P10'){
   console.error('Database index mismatch',{action,code:dbCode,message:msg.slice(0,400)});
   return reply({error:'Bazada kerakli noyob indeks mavjud emas. Neon migratsiyalarini qo‘llang.',code:'DATABASE_INDEX_MISSING'},503);
  }
   if (['42P01', '42703', '42883'].includes(dbCode)) {
    console.error('Database schema mismatch',{action,code:dbCode,message:msg.slice(0,400)});
    return reply({
     error: 'Baza yangilanishi yakunlanmagan. Administrator production deploy logidagi migratsiya natijasini tekshirsin.',
     code:'DATABASE_SCHEMA_OUTDATED'
    }, 503);
   }
  if((e as {code?:string}).code==='23514'&&msg.includes('telegram_states'))return reply({error:'Telegram bot holati uchun 003 migratsiya bajarilmagan.'},503);
  if((e as {code?:string}).code==='23505')return reply({error:'Bunday taklif yoki yozuv allaqachon mavjud.'},409);
  console.error('API failure',{action,code:(e as {code?:string}).code||'INTERNAL',message:msg.slice(0,400)});return reply({error:'Serverda xatolik. Baza sozlamalari va server logini tekshiring.'},500);
 }
}

export default handler;
