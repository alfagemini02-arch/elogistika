import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash, createHmac, randomBytes, randomInt, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { neon } from '@neondatabase/serverless';
import { z } from 'zod';

type Point=[number,number];
type User={id:string;name:string;role:'driver'|'shipper'|'dispatcher';phone:string;phone_verified:boolean;onboarding_complete:boolean;has_password:boolean;verified:boolean;admin:boolean;telegram_id?:string;telegram_username?:string;tracking_trip?:string|null};
type Listing={id:string;owner_id:string;kind:'cargo'|'truck';title:string;origin:string;destination:string;pickup:Point;dropoff:Point;position:Point;route:Point[];route_kind:'road'|'approximate';distance_km:number;weight:number;volume:number;length:number;free_weight:number;free_volume:number;free_length:number;body:'tent'|'ref'|'bort'|'van'|'manipulator';vehicle:'labo'|'porter'|'isuzu'|'man'|'fura';payment:'cash'|'card'|'bank_vat'|'bank';price:number;payment_term:string;departure:string;expires_at:string;created_at:string;gps_at?:string;dogruz:boolean;urgent:boolean;status:string;description:string;owner_name:string;owner_role:'driver'|'shipper'|'dispatcher';verified:boolean;rating?:number;phone?:string;plate:string;loading:'rear'|'side'|'top';temp_min?:number|null;temp_max?:number|null};
const pointSchema=z.tuple([z.number().min(55).max(74),z.number().min(36).max(46)]);
const distance=(a:Point,b:Point)=>{const rad=Math.PI/180,x=(b[1]-a[1])*rad,y=(b[0]-a[0])*rad,h=Math.sin(x/2)**2+Math.cos(a[1]*rad)*Math.cos(b[1]*rad)*Math.sin(y/2)**2;return 6371*2*Math.asin(Math.min(1,Math.sqrt(h)));};
const listingSchema=z.object({id:z.uuid(),kind:z.enum(['cargo','truck']),title:z.string().trim().min(3).max(120),origin:z.string().trim().min(2).max(100),destination:z.string().trim().min(2).max(100),pickup:pointSchema,dropoff:pointSchema,weight:z.number().positive().max(100),volume:z.number().positive().max(300),length:z.number().positive().max(30),body:z.enum(['tent','ref','bort','van','manipulator']),vehicle:z.enum(['labo','porter','isuzu','man','fura']),payment:z.enum(['cash','card','bank_vat','bank']),price:z.number().int().min(0).max(1_000_000_000),payment_term:z.string().trim().min(2).max(120),departure:z.iso.datetime({offset:true}),dogruz:z.boolean(),urgent:z.boolean(),description:z.string().trim().max(1500),plate:z.string().trim().max(20),loading:z.enum(['rear','side','top']),temp_min:z.number().min(-40).max(40).nullable(),temp_max:z.number().min(-40).max(40).nullable()}).superRefine((value,context)=>{if(distance(value.pickup,value.dropoff)<1)context.addIssue({code:'custom',message:'Jo‘nash va manzil kamida 1 km farq qilsin.'});if(value.temp_min!=null&&value.temp_max!=null&&value.temp_min>value.temp_max)context.addIssue({code:'custom',message:'Harorat oralig‘i noto‘g‘ri.'});if(value.body==='ref'&&(value.temp_min==null||value.temp_max==null))context.addIssue({code:'custom',message:'Sovutkich uchun harorat oralig‘ini kiriting.'});});
const phoneSchema=z.string().trim().regex(/^\+998\d{9}$/,'Telefon +998901234567 shaklida bo‘lsin.');
const passwordSchema=z.string().min(8).max(128);
const nameSchema=z.string().trim().min(2).max(80);
const verificationCodeSchema=z.string().regex(/^\d{6}$/);
const profileSchema=z.object({name:nameSchema,role:z.enum(['driver','shipper','dispatcher'])});
function project(point:Point,route:Point[]){let total=0,best=Infinity,along=0;const lengths=route.slice(1).map((next,index)=>distance(route[index],next)),full=lengths.reduce((sum,value)=>sum+value,0);for(let index=0;index<route.length-1;index++){const a=route[index],b=route[index+1],cos=Math.cos(point[1]*Math.PI/180),dx=(b[0]-a[0])*cos,dy=b[1]-a[1],t=Math.max(0,Math.min(1,(((point[0]-a[0])*cos*dx)+(point[1]-a[1])*dy)/(dx*dx+dy*dy||1))),offset=distance(point,[a[0]+(b[0]-a[0])*t,a[1]+dy*t]);if(offset<best){best=offset;along=total+lengths[index]*t;}total+=lengths[index];}return {offset:best,fraction:full?along/full:0};}
function matchCargo(truck:Listing,cargo:Listing,radius=15){if(truck.kind!=='truck'||cargo.kind!=='cargo'||!truck.dogruz||!cargo.dogruz||cargo.status!=='active'||truck.status!=='active'||truck.owner_id===cargo.owner_id)return null;if(new Date(cargo.expires_at).getTime()<Date.now()||new Date(truck.expires_at).getTime()<Date.now())return null;if(cargo.weight>truck.free_weight||cargo.volume>truck.free_volume||cargo.length>truck.free_length||cargo.body!==truck.body||cargo.loading!==truck.loading||cargo.payment!==truck.payment)return null;if(cargo.body==='ref'&&(truck.temp_min==null||truck.temp_max==null||cargo.temp_min==null||cargo.temp_max==null||truck.temp_min>cargo.temp_min||truck.temp_max<cargo.temp_max))return null;if(Math.abs(new Date(cargo.departure).getTime()-new Date(truck.departure).getTime())>24*3600000)return null;const a=project(cargo.pickup,truck.route),b=project(cargo.dropoff,truck.route),now=project(truck.position,truck.route);if(a.offset>radius||b.offset>radius||b.fraction<=a.fraction||a.fraction<now.fraction-.02)return null;return {cargo,detour:Math.round((a.offset+b.offset)*20)/10,approximate:true};}

const cities:Record<string,Point>={Toshkent:[69.2401,41.2995],Samarqand:[66.9597,39.6542],Buxoro:[64.4286,39.7681],Jizzax:[67.8422,40.1158],Guliston:[68.7842,40.4897],'Farg‘ona':[71.7864,40.3864],Andijon:[72.3442,40.7821],Navoiy:[65.3792,40.1039]};
const demoNow=Date.now(),demoExamples:[string,string,string,number,number,'cargo'|'truck',number][]=[['Toshkent','Samarqand','Qurilish materiallari',4,1800000,'cargo',0],['Toshkent','Farg‘ona','Qadoqlangan oziq-ovqat',2,1200000,'cargo',1],['Jizzax','Navoiy','Mebel va uy jihozlari',1.5,850000,'cargo',2],['Andijon','Toshkent','To‘qimachilik mahsulotlari',3,1600000,'cargo',3],['Samarqand','Buxoro','Maishiy texnika',2.5,950000,'cargo',4],['Guliston','Samarqand','Qurilish asboblari',1,600000,'cargo',5],['Toshkent','Buxoro','MAN · Tent',20,3200000,'truck',6],['Toshkent','Andijon','Isuzu · Yopiq kuzov',5,1800000,'truck',7],['Farg‘ona','Toshkent','Fura · Tent',20,2800000,'truck',8],['Samarqand','Toshkent','Porter · Tent',2,1200000,'truck',9]];
const demoListings:Listing[]=demoExamples.map(([origin,destination,title,weight,price,kind,index])=>{const pickup=cities[origin],dropoff=cities[destination],route:Point[]=origin==='Toshkent'&&destination==='Buxoro'?[pickup,cities.Guliston,cities.Jizzax,cities.Samarqand,cities.Navoiy,dropoff]:[pickup,dropoff];return {id:`00000000-0000-4000-8000-${String(index+1).padStart(12,'0')}`,owner_id:`demo-${index}`,kind,title,origin,destination,pickup,dropoff,position:pickup,route,route_kind:'approximate',distance_km:Math.round(distance(pickup,dropoff)),weight,volume:weight*4,length:kind==='truck'?13:2,free_weight:index===6?8:weight,free_volume:index===6?32:weight*4,free_length:index===6?6:kind==='truck'?13:2,body:index===7?'van':'tent',vehicle:weight>=10?'fura':weight>2?'isuzu':'porter',payment:index===3?'bank_vat':'cash',payment_term:'Yuk tushirilganda',price,departure:new Date(demoNow+2*3600000).toISOString(),expires_at:new Date(demoNow+48*3600000).toISOString(),created_at:new Date(demoNow-index*12*60000).toISOString(),dogruz:true,urgent:index===1,status:'active',description:'Bu namuna e’lon. Haqiqiy buyurtma emas.',owner_name:'E-Logistika demo',owner_role:kind==='truck'?'driver':'shipper',verified:false,plate:'',loading:'rear',temp_min:null,temp_max:null};});

const scrypt=promisify(scryptCallback);
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
async function hashPassword(password:string){const salt=randomBytes(16).toString('hex'),hash=await scrypt(password,salt,64) as Buffer;return `${salt}:${hash.toString('hex')}`;}
async function verifyPassword(password:string,stored:string){const [salt,hash]=stored.split(':');if(!salt||!hash)return false;const actual=await scrypt(password,salt,64) as Buffer,expected=Buffer.from(hash,'hex');return actual.length===expected.length&&timingSafeEqual(actual,expected);}
function newSession(){const token=randomBytes(32).toString('base64url');return {token,hash:digest(token)};}
function validateTelegram(raw:string,token:string,now=Date.now()){const params=new URLSearchParams(raw),hash=params.get('hash');if(!hash||!/^\w{64}$/.test(hash))throw new Error('Telegram imzosi noto‘g‘ri.');if(new Set(params.keys()).size!==[...params.keys()].length)throw new Error('Telegram maydonlari takrorlangan.');params.delete('hash');const auth=Number(params.get('auth_date'));if(!Number.isFinite(auth)||now/1000-auth>3600||auth>now/1000+30)throw new Error('Telegram sessiyasi eskirgan. Ilovani qayta oching.');const check=[...params].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([key,value])=>`${key}=${value}`).join('\n'),secret=createHmac('sha256','WebAppData').update(token).digest(),actual=createHmac('sha256',secret).update(check).digest(),expected=Buffer.from(hash,'hex');if(expected.length!==actual.length||!timingSafeEqual(expected,actual))throw new Error('Telegram imzosi noto‘g‘ri.');const user=JSON.parse(params.get('user')||'{}');if(!Number.isSafeInteger(user.id)||user.id<=0||typeof user.first_name!=='string')throw new Error('Telegram profili noto‘g‘ri.');return user as {id:number;first_name:string;last_name?:string;username?:string};}

class HttpError extends Error { constructor(public status:number,message:string){super(message);} }
const fail=(status:number,message:string):never=>{throw new HttpError(status,message);};
const database=()=>process.env.DATABASE_URL?neon(process.env.DATABASE_URL):fail(503,'Neon bazasi hali ulanmagan. README bo‘yicha DATABASE_URL ni sozlang.');
type DB=ReturnType<typeof database>;
let authSchemaReady:Promise<void>|null=null;
async function ensureAuthSchema(sql:DB){
 if(authSchemaReady)return authSchemaReady;
 authSchemaReady=(async()=>{
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_verified_at timestamptz`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_complete boolean NOT NULL DEFAULT false`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_username text`;
  await sql`CREATE TABLE IF NOT EXISTS phone_verifications (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),phone text NOT NULL,name text NOT NULL,password_hash text NOT NULL,link_token_hash text NOT NULL UNIQUE,code_hash text,telegram_id bigint,chat_id bigint,attempts integer NOT NULL DEFAULT 0,expires_at timestamptz NOT NULL DEFAULT now()+interval '15 minutes',code_expires_at timestamptz,used_at timestamptz,created_at timestamptz NOT NULL DEFAULT now())`;
  await sql`CREATE INDEX IF NOT EXISTS phone_verifications_phone ON phone_verifications(phone,created_at DESC)`;
  await sql`CREATE INDEX IF NOT EXISTS phone_verifications_expiry ON phone_verifications(expires_at) WHERE used_at IS NULL`;
  await sql`CREATE TABLE IF NOT EXISTS telegram_states (telegram_id bigint PRIMARY KEY,chat_id bigint NOT NULL,step text NOT NULL CHECK(step IN ('need_phone','need_name','need_role','verify_contact')),challenge_id uuid REFERENCES phone_verifications(id) ON DELETE SET NULL,updated_at timestamptz NOT NULL DEFAULT now())`;
  await sql`CREATE TABLE IF NOT EXISTS telegram_updates (update_id bigint PRIMARY KEY,processed_at timestamptz NOT NULL DEFAULT now())`;
 })().catch(error=>{authSchemaReady=null;throw error;});
 return authSchemaReady;
}
const uid=(v:unknown)=>z.uuid().parse(v);
const numberFields=['weight','volume','length','free_weight','free_volume','free_length','price','distance_km','rating'];
function listing(row:Record<string,unknown>):Listing {const copy={...row}; delete copy.pickup_geom;delete copy.dropoff_geom;delete copy.route_geom;for(const key of numberFields)if(copy[key]!=null)copy[key]=Number(copy[key]);return copy as unknown as Listing;}
function publicUser(u:Record<string,unknown>):User {return {id:String(u.id),name:String(u.name),phone:String(u.phone||''),phone_verified:!!u.phone_verified_at,onboarding_complete:!!u.onboarding_complete,has_password:!!u.password_hash,role:u.role as User['role'],verified:!!u.verified,admin:!!u.admin,telegram_id:u.telegram_id?String(u.telegram_id):undefined,telegram_username:u.telegram_username?String(u.telegram_username):undefined,tracking_trip:u.tracking_trip as string|null};}
async function actor(req:IncomingMessage,sql:DB){const token=req.headers.authorization?.replace(/^Bearer /,'');if(!token||token.length>200)fail(401,'Davom etish uchun hisobingizga kiring.');const rows=await sql`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=${digest(token!)} AND s.expires_at>now() AND NOT u.suspended`;if(!rows.length)fail(401,'Sessiya tugagan. Qaytadan kiring.');return publicUser(rows[0]);}
async function limit(sql:DB,key:string,max=60,seconds=60){const rows=await sql`INSERT INTO rate_limits(key,hits,reset_at) VALUES(${key},1,now()+${seconds}*interval '1 second') ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN rate_limits.reset_at<now() THEN 1 ELSE rate_limits.hits+1 END, reset_at=CASE WHEN rate_limits.reset_at<now() THEN now()+${seconds}*interval '1 second' ELSE rate_limits.reset_at END RETURNING hits`;if(rows[0].hits>max)fail(429,'Juda ko‘p urinish. Birozdan so‘ng qayta urinib ko‘ring.');}
async function readBody(req:IncomingMessage & {body?:unknown}) {if(req.body!==undefined){const raw=typeof req.body==='string'?req.body:JSON.stringify(req.body);if(Buffer.byteLength(raw)>32768)fail(413,'So‘rov hajmi juda katta.');return typeof req.body==='string'?JSON.parse(raw):req.body;}let size=0;const parts:Buffer[]=[];for await(const chunk of req){const b=Buffer.from(chunk);size+=b.length;if(size>32768)fail(413,'So‘rov hajmi juda katta.');parts.push(b);}return JSON.parse(Buffer.concat(parts).toString()||'{}');}
async function road(pickup:Point,dropoff:Point){return {route:[pickup,dropoff],route_kind:'approximate' as const,distance_km:Math.round(distance(pickup,dropoff))};}
async function session(sql:DB,user:Record<string,unknown>){if(user.suspended)fail(403,'Hisob vaqtincha cheklangan.');const s=newSession();await sql`INSERT INTO sessions(token_hash,user_id) VALUES(${s.hash},${user.id})`;return {user:publicUser(user),token:s.token};}
async function telegramCall<T=any>(method:string,payload:Record<string,unknown>){const token=process.env.TELEGRAM_BOT_TOKEN;if(!token)fail(503,'Telegram bot tokeni sozlanmagan.');const res=await fetch(`https://api.telegram.org/bot${token}/${method}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(7000)});const result=await res.json().catch(()=>({ok:false,description:`HTTP ${res.status}`}));if(!res.ok||!result.ok)throw new Error(`Telegram ${method}: ${result.description||res.statusText}`);return result.result as T;}
const telegramSend=(chatId:number,text:string,markup?:unknown)=>telegramCall('sendMessage',{chat_id:chatId,text,reply_markup:markup});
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
   telegramCall('setMyCommands',{commands:[{command:'start',description:'Ro‘yxatdan o‘tish va bosh menyu'},{command:'app',description:'E-Logistika Mini App’ni ochish'},{command:'profile',description:'Profilim'},{command:'listings',description:'E’lonlarim'},{command:'help',description:'Yordam'}]}),
   telegramCall('setMyDescription',{description:'O‘zbekiston bo‘ylab yuk va transport topish, e’lon joylash va reyslarni boshqarish.'}),
   telegramCall('setMyShortDescription',{short_description:'Yukingizga yo‘l toping.'})
  ]);
  return {bot:`@${username}`,webhook:root+'/api?action=telegram-webhook'};
 })().catch(error=>{telegramSetup=null;throw error;});
 return telegramSetup;
}
async function sendBotMenu(chatId:number,name='foydalanuvchi'){await telegramSend(chatId,`Assalomu alaykum, ${name}!\n\nE-Logistika orqali yuk yoki transport toping, e’lonlaringizni boshqaring va reys holatini kuzating.`,botMenuMarkup());}
function normalizeTelegramPhone(value:unknown){let digits=String(value||'').replace(/\D/g,'');if(digits.length===9)digits='998'+digits;return '+'+digits;}
async function sendBotAction(sql:DB,chatId:number,tgId:number,action:string){const users=await sql`SELECT * FROM users WHERE telegram_id=${tgId} AND NOT suspended`;const user=users[0];if(!user?.onboarding_complete){await telegramSend(chatId,'Avval ro‘yxatdan o‘ting: telefon raqamingizni yuboring.',contactKeyboard);return;}if(action==='profile')await telegramSend(chatId,`👤 ${user.name}\n📱 ${user.phone}\n🎯 Rol: ${user.role}\n${user.verified?'✅ Tasdiqlangan':'ℹ️ Hali administrator tasdiqlamagan'}`,botMenuMarkup());else if(action==='listings'){const rows=await sql`SELECT kind,title,origin,destination,status FROM listings WHERE owner_id=${user.id} ORDER BY created_at DESC LIMIT 8`;const text=rows.length?'📦 Oxirgi e’lonlaringiz:\n\n'+rows.map((r:any,i:number)=>`${i+1}. ${r.kind==='truck'?'🚚':'📦'} ${r.title}\n${r.origin} → ${r.destination} · ${r.status}`).join('\n\n'):'Sizda hali e’lon yo‘q.';await telegramSend(chatId,text,botMenuMarkup());}else if(action==='gps')await telegramSend(chatId,'📍 GPS ishlatish:\n1. Mini App ichida transport e’lonini yarating.\n2. Reyslarim bo‘limida “GPS ulash”ni bosing.\n3. Shu chatga Telegram “Jonli joylashuv” yuboring.',botMenuMarkup());else if(action==='app')await telegramSend(chatId,'E-Logistika Mini App’ni oching:',botMenuMarkup());else await telegramSend(chatId,'E-Logistika yordam:\n/start — bosh menyu\n/app — ilovani ochish\n/profile — profil\n/listings — e’lonlarim\n/help — yordam',botMenuMarkup());}
async function webhook(req:IncomingMessage,sql:DB,body:any){
 if(!process.env.TELEGRAM_WEBHOOK_SECRET||req.headers['x-telegram-bot-api-secret-token']!==process.env.TELEGRAM_WEBHOOK_SECRET)fail(403,'Webhook imzosi noto‘g‘ri.');
 const updateId=Number(body.update_id);if(!Number.isSafeInteger(updateId))return {ok:true};
 const fresh=await sql`INSERT INTO telegram_updates(update_id) VALUES(${updateId}) ON CONFLICT DO NOTHING RETURNING update_id`;if(!fresh.length)return {ok:true};
 try{
  const callback=body.callback_query;
  if(callback?.from?.id&&callback.message?.chat?.type==='private'){
   await telegramCall('answerCallbackQuery',{callback_query_id:callback.id});const chatId=Number(callback.message.chat.id),tgId=Number(callback.from.id),action=String(callback.data||'');
   if(action.startsWith('role_')){const role=action.slice(5);if(!['driver','shipper','dispatcher'].includes(role)){await telegramSend(chatId,'Rol noto‘g‘ri tanlandi. /start orqali qayta urinib ko‘ring.');return {ok:true};}const states=await sql`SELECT step FROM telegram_states WHERE telegram_id=${tgId}`;if(states[0]?.step!=='need_role'){await telegramSend(chatId,'Bu rol tanlovi eskirgan. /start orqali profilingizni tekshiring.');return {ok:true};}const rows=await sql`UPDATE users SET role=${role},onboarding_complete=true WHERE telegram_id=${tgId} AND phone_verified_at IS NOT NULL RETURNING *`;if(!rows.length){await telegramSend(chatId,'Avval telefon raqamingizni tasdiqlang.',contactKeyboard);return {ok:true};}await sql`DELETE FROM telegram_states WHERE telegram_id=${tgId}`;await sendBotMenu(chatId,rows[0].name);return {ok:true};}
   await sendBotAction(sql,chatId,tgId,action);
   return {ok:true};
  }
  const m=body.message||body.edited_message;if(!m?.from?.id||m.chat?.type!=='private')return {ok:true};
  const tgId=Number(m.from.id),chatId=Number(m.chat.id),text=String(m.text||'').trim();
  if(text.startsWith('/start')){
   const start=text.split(/\s+/,2)[1]||'';
   if(start.startsWith('verify_')){const raw=start.slice(7),rows=await sql`SELECT id FROM phone_verifications WHERE link_token_hash=${digest(raw)} AND used_at IS NULL AND expires_at>now()`;if(!rows.length){await telegramSend(chatId,'Tasdiqlash havolasi eskirgan yoki noto‘g‘ri. Saytdan yangi kod so‘rang.',removeKeyboard);return {ok:true};}await sql`INSERT INTO telegram_states(telegram_id,chat_id,step,challenge_id) VALUES(${tgId},${chatId},'verify_contact',${rows[0].id}) ON CONFLICT(telegram_id) DO UPDATE SET chat_id=EXCLUDED.chat_id,step=EXCLUDED.step,challenge_id=EXCLUDED.challenge_id,updated_at=now()`;await telegramSend(chatId,'Web ro‘yxatdan o‘tishni tasdiqlash uchun pastdagi tugma orqali aynan o‘zingizning telefon raqamingizni yuboring.',contactKeyboard);return {ok:true};}
    const users=await sql`SELECT * FROM users WHERE telegram_id=${tgId} AND NOT suspended`;if(users[0]?.onboarding_complete){await sendBotMenu(chatId,users[0].name);return {ok:true};}if(users[0]?.phone_verified_at){await sql`INSERT INTO telegram_states(telegram_id,chat_id,step) VALUES(${tgId},${chatId},'need_role') ON CONFLICT(telegram_id) DO UPDATE SET chat_id=EXCLUDED.chat_id,step='need_role',challenge_id=NULL,updated_at=now()`;await telegramSend(chatId,'Telefoningiz tasdiqlangan. Ro‘yxatdan o‘tishni yakunlash uchun rolingizni tanlang.',roleKeyboard);return {ok:true};}
   await sql`INSERT INTO telegram_states(telegram_id,chat_id,step) VALUES(${tgId},${chatId},'need_phone') ON CONFLICT(telegram_id) DO UPDATE SET chat_id=EXCLUDED.chat_id,step='need_phone',challenge_id=NULL,updated_at=now()`;
   await telegramSend(chatId,'E-Logistika ro‘yxatdan o‘tishi 2 qadamdan iborat.\n\n1️⃣ Telefon raqamingizni pastdagi tugma orqali yuboring.\n2️⃣ Ism va familiyangizni yozing.',contactKeyboard);return {ok:true};
  }
  const stateRows=await sql`SELECT * FROM telegram_states WHERE telegram_id=${tgId}`;const state=stateRows[0];
  if(m.contact){if(Number(m.contact.user_id)!==tgId){await telegramSend(chatId,'Faqat o‘zingizning Telegram telefon raqamingizni yuboring.',contactKeyboard);return {ok:true};}const phone=normalizeTelegramPhone(m.contact.phone_number);if(!/^\+998\d{9}$/.test(phone)){await telegramSend(chatId,'Hozircha faqat +998 formatidagi O‘zbekiston raqamlari qo‘llanadi.',contactKeyboard);return {ok:true};}
   if(state?.step==='verify_contact'&&state.challenge_id){const challenges=await sql`SELECT * FROM phone_verifications WHERE id=${state.challenge_id} AND used_at IS NULL AND expires_at>now()`;const challenge=challenges[0];if(!challenge||challenge.phone!==phone){await telegramSend(chatId,'Yuborilgan raqam saytda kiritilgan raqam bilan mos emas.',contactKeyboard);return {ok:true};}const code=String(randomInt(100000,1000000));await sql`UPDATE phone_verifications SET code_hash=${digest(`${challenge.id}:${code}`)},telegram_id=${tgId},chat_id=${chatId},code_expires_at=now()+interval '10 minutes',attempts=0 WHERE id=${challenge.id}`;await sql`DELETE FROM telegram_states WHERE telegram_id=${tgId}`;await telegramSend(chatId,`✅ Telefon tasdiqlandi.\n\nE-Logistika saytidagi tasdiqlash kodi: ${code}\n\nKod 10 daqiqa amal qiladi. Uni hech kimga bermang.`,removeKeyboard);return {ok:true};}
   const byPhone=await sql`SELECT * FROM users WHERE phone=${phone}`;const byTelegram=await sql`SELECT * FROM users WHERE telegram_id=${tgId}`;if(byPhone[0]?.telegram_id&&Number(byPhone[0].telegram_id)!==tgId){await telegramSend(chatId,'Bu telefon boshqa Telegram hisobiga ulangan. Administratorga murojaat qiling.',removeKeyboard);return {ok:true};}if(byPhone[0]&&byTelegram[0]&&byPhone[0].id!==byTelegram[0].id){await telegramSend(chatId,'Telefon va Telegram hisoblari turli profillarga ulangan. Administratorga murojaat qiling.',removeKeyboard);return {ok:true};}
   if(byPhone[0])await sql`UPDATE users SET telegram_id=${tgId},telegram_username=${m.from.username||null},phone_verified_at=now() WHERE id=${byPhone[0].id}`;
   else if(byTelegram[0])await sql`UPDATE users SET phone=${phone},phone_verified_at=now(),telegram_username=${m.from.username||null} WHERE id=${byTelegram[0].id}`;
   else await sql`INSERT INTO users(telegram_id,telegram_username,name,phone,phone_verified_at) VALUES(${tgId},${m.from.username||null},${`${m.from.first_name||''} ${m.from.last_name||''}`.trim().slice(0,80)||'Telegram foydalanuvchi'},${phone},now())`;
   await sql`INSERT INTO telegram_states(telegram_id,chat_id,step) VALUES(${tgId},${chatId},'need_name') ON CONFLICT(telegram_id) DO UPDATE SET chat_id=EXCLUDED.chat_id,step='need_name',challenge_id=NULL,updated_at=now()`;await telegramSend(chatId,'✅ Telefon tasdiqlandi. Endi ism va familiyangizni bitta xabarda yozing. Masalan: Jasurbek Aliyev',removeKeyboard);return {ok:true};
  }
   if(state?.step==='need_name'&&text&&!text.startsWith('/')){if(text.length<2||text.length>80){await telegramSend(chatId,'Ism va familiya 2–80 belgidan iborat bo‘lsin. Qayta yozing.');return {ok:true};}const rows=await sql`UPDATE users SET name=${text} WHERE telegram_id=${tgId} AND phone_verified_at IS NOT NULL RETURNING *`;if(!rows.length){await telegramSend(chatId,'Avval telefon raqamingizni tasdiqlang.',contactKeyboard);return {ok:true};}await sql`UPDATE telegram_states SET step='need_role',updated_at=now() WHERE telegram_id=${tgId}`;await telegramSend(chatId,'Oxirgi qadam: E-Logistika’dan qaysi rolda foydalanasiz?',roleKeyboard);return {ok:true};}
  if(m.location&&m.location.live_period){const p=pointSchema.safeParse([m.location.longitude,m.location.latitude]);if(p.success){const at=new Date((m.edit_date||m.date)*1000).toISOString();const rows=await sql`UPDATE listings l SET position=${JSON.stringify(p.data)}::jsonb,gps_at=${at},updated_at=now() FROM users u WHERE u.telegram_id=${tgId} AND NOT u.suspended AND l.id=u.tracking_trip AND l.owner_id=u.id AND l.kind='truck' AND l.status='active' AND l.expires_at>now() AND (l.gps_at IS NULL OR l.gps_at<${at}::timestamptz) RETURNING l.id`;if(rows.length)await telegramSend(chatId,'📍 Jonli joylashuv qabul qilindi va faol reysga ulandi.');}return {ok:true};}
  if(['/app','/profile','/listings','/help'].includes(text)||['🚀 Ilovani ochish','👤 Profilim','📦 E’lonlarim','❓ Yordam'].includes(text)){const action=text.includes('profile')||text.includes('Profil')?'profile':text.includes('listing')||text.includes('E’lon')?'listings':text.includes('help')||text.includes('Yordam')?'help':'app';await sendBotAction(sql,chatId,tgId,action);return {ok:true};}
  await telegramSend(chatId,'Buyruq tushunilmadi. Bosh menyudan foydalaning yoki /help yuboring.',botMenuMarkup());return {ok:true};
 }catch(e){await sql`DELETE FROM telegram_updates WHERE update_id=${updateId}`;throw e;}
}

export async function handler(req:IncomingMessage & {body?:unknown},res:ServerResponse){
 res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
 const url=new URL(req.url||'/', 'http://localhost');const action=url.searchParams.get('action')||'config';const method=req.method||'GET';
 const reply=(data:unknown,status=200)=>{res.statusCode=status;res.end(JSON.stringify(data));};
 try {
  if(!['GET','POST','PATCH','DELETE'].includes(method))fail(405,'Usul qo‘llanmaydi.');
   if(action==='config'&&method==='GET'){let botReady=false,botError='';if(process.env.TELEGRAM_BOT_TOKEN){try{await configureTelegramBot();botReady=true;}catch(error){botError=(error as Error).message;console.error('Telegram auto-setup failed',{message:botError});}}return reply({demo:!process.env.DATABASE_URL,telegram:!!process.env.TELEGRAM_BOT_TOKEN,botReady,botError,botUsername:(process.env.TELEGRAM_BOT_USERNAME||process.env.VITE_TELEGRAM_BOT_USERNAME||'').replace(/^@/,''),routing:!!process.env.VITE_YANDEX_ROUTER_API_KEY});}
  if(action==='listings'&&method==='GET'&&!process.env.DATABASE_URL)return reply({items:demoListings,demo:true,hasMore:false});
  const sql=database();
  await ensureAuthSchema(sql);
  if(action==='health'&&method==='GET'){await sql`SELECT 1`;return reply({ok:true});}
  if(action==='telegram-webhook'&&method==='POST')return reply(await webhook(req,sql,await readBody(req)));
  if(method!=='GET'){
   const origin=req.headers.origin;const expected=process.env.APP_URL??fail(503,'APP_URL sozlanmagan.');
   if(origin!==new URL(expected).origin)fail(403,'So‘rov manbasi ruxsat etilmagan.');
   if(!req.headers['content-type']?.startsWith('application/json'))fail(415,'JSON talab qilinadi.');
  }
   if(action==='auth'&&method==='POST'){
    const b=z.object({mode:z.enum(['login','register-start','register-verify','telegram']),phone:phoneSchema.optional(),password:passwordSchema.optional(),name:nameSchema.optional(),challengeId:z.uuid().optional(),code:verificationCodeSchema.optional(),initData:z.string().max(8192).optional()}).parse(await readBody(req));
   const ip=process.env.VERCEL?String(req.headers['x-vercel-forwarded-for']||req.socket.remoteAddress):String(req.socket.remoteAddress);
   await limit(sql,'auth-ip:'+digest(ip),20,900);
   if(b.mode==='telegram'){
    if(!process.env.TELEGRAM_BOT_TOKEN||!b.initData)fail(503,'Telegram kirishi sozlanmagan.');
    let tg;try{tg=validateTelegram(b.initData!,process.env.TELEGRAM_BOT_TOKEN!);}catch(e){fail(401,(e as Error).message);}
    const name=`${tg!.first_name} ${tg!.last_name||''}`.trim().slice(0,80);
     const rows=await sql`INSERT INTO users(telegram_id,telegram_username,name) VALUES(${tg!.id},${tg!.username||null},${name}) ON CONFLICT(telegram_id) DO UPDATE SET telegram_username=EXCLUDED.telegram_username RETURNING *`;return reply(await session(sql,rows[0]));
   }
    if(b.mode==='register-start'){
      const phone=phoneSchema.parse(b.phone),password=passwordSchema.parse(b.password),name=nameSchema.parse(b.name);await limit(sql,'auth-phone:'+digest(phone),6,900);const exists=await sql`SELECT id FROM users WHERE phone=${phone}`;if(exists.length)fail(409,'Bu telefon bilan hisob mavjud. Kirish bo‘limidan foydalaning.');const username=(process.env.TELEGRAM_BOT_USERNAME||process.env.VITE_TELEGRAM_BOT_USERNAME||'').replace(/^@/,'');if(!process.env.TELEGRAM_BOT_TOKEN||!username)fail(503,'Telegram bot username yoki tokeni sozlanmagan.');const linkToken=randomBytes(24).toString('base64url'),passwordHash=await hashPassword(password);await sql`UPDATE phone_verifications SET used_at=now() WHERE phone=${phone} AND used_at IS NULL`;const rows=await sql`INSERT INTO phone_verifications(phone,name,password_hash,link_token_hash) VALUES(${phone},${name},${passwordHash},${digest(linkToken)}) RETURNING id,expires_at`;return reply({challengeId:rows[0].id,botUrl:`https://t.me/${username}?start=verify_${linkToken}`,expiresAt:rows[0].expires_at},201);
   }
    if(b.mode==='register-verify'){
      const challengeId=z.uuid().parse(b.challengeId),code=verificationCodeSchema.parse(b.code);const codeHash=digest(`${challengeId}:${code}`);const rows=await sql`WITH verified AS (UPDATE phone_verifications SET used_at=now(),attempts=attempts+1 WHERE id=${challengeId} AND code_hash=${codeHash} AND used_at IS NULL AND expires_at>now() AND code_expires_at>now() AND attempts<5 RETURNING *), created AS (INSERT INTO users(phone,password_hash,name,telegram_id,phone_verified_at,onboarding_complete) SELECT phone,password_hash,name,telegram_id,now(),false FROM verified ON CONFLICT DO NOTHING RETURNING *) SELECT * FROM created`;if(!rows.length){await sql`UPDATE phone_verifications SET attempts=attempts+1 WHERE id=${challengeId} AND used_at IS NULL`;fail(400,'Kod noto‘g‘ri, eskirgan yoki telefon allaqachon ro‘yxatdan o‘tgan.');}await sql`DELETE FROM telegram_states WHERE challenge_id=${challengeId}`;return reply(await session(sql,rows[0]),201);
    }
     const phone=phoneSchema.parse(b.phone),password=passwordSchema.parse(b.password);await limit(sql,'auth-phone:'+digest(phone),10,900);const rows=await sql`SELECT * FROM users WHERE phone=${phone}`;
   const stored=rows[0]?.password_hash||'00000000000000000000000000000000:'+ '00'.repeat(64);
     if(!await verifyPassword(password,stored)||!rows.length)fail(401,'Telefon yoki parol noto‘g‘ri.');if(!rows[0].phone_verified_at)fail(403,'Telefon Telegram orqali tasdiqlanmagan.');return reply(await session(sql,rows[0]));
  }
  if(action==='listings'&&method==='GET'){
   const kind=url.searchParams.get('kind');const from=url.searchParams.get('from')||'';const to=url.searchParams.get('to')||'';
   const offset=z.coerce.number().int().min(0).max(10000).parse(url.searchParams.get('offset')||0);
   const rows=await sql`SELECT l.*,u.name owner_name,u.role owner_role,u.verified,(SELECT round(avg(r.rating),1) FROM reviews r WHERE r.target_id=u.id) rating FROM listings l JOIN users u ON u.id=l.owner_id WHERE l.status='active' AND l.expires_at>now() AND NOT u.suspended AND (${kind}::text IS NULL OR l.kind=${kind}) AND (${from}='' OR l.origin ILIKE ${'%'+from+'%'}) AND (${to}='' OR l.destination ILIKE ${'%'+to+'%'}) ORDER BY l.created_at DESC,l.id LIMIT 101 OFFSET ${offset}`;
   return reply({items:rows.slice(0,100).map(listing),demo:false,hasMore:rows.length>100});
  }
  const user=await actor(req,sql);
  if(method!=='GET')await limit(sql,'write:'+user.id,60,60);
  if(action==='me'&&method==='GET')return reply({user});
  if(action==='logout'&&method==='POST'){await sql`DELETE FROM sessions WHERE token_hash=${digest(req.headers.authorization!.slice(7))}`;return reply({ok:true});}
  if(action==='profile'&&method==='PATCH'){
    const b=profileSchema.parse(await readBody(req));const current=await sql`SELECT phone_verified_at FROM users WHERE id=${user.id}`;if(!current[0]?.phone_verified_at)fail(400,'Avval telefonni Telegram orqali tasdiqlang.');const rows=await sql`UPDATE users SET verified=CASE WHEN name<>${b.name} OR role<>${b.role} THEN false ELSE verified END,name=${b.name},role=${b.role},onboarding_complete=true WHERE id=${user.id} RETURNING *`;return reply({user:publicUser(rows[0])});
  }
  if(action==='password'&&method==='PATCH'){
    const b=z.object({current:z.string().max(128),next:z.string().min(8).max(128)}).parse(await readBody(req));const rows=await sql`SELECT password_hash FROM users WHERE id=${user.id}`;if(!rows[0].password_hash||!await verifyPassword(b.current,rows[0].password_hash))fail(401,'Joriy parol noto‘g‘ri.');const hash=await hashPassword(b.next);await sql.transaction([sql`UPDATE users SET password_hash=${hash} WHERE id=${user.id}`,sql`DELETE FROM sessions WHERE user_id=${user.id}`]);return reply({ok:true});
  }
  if(action==='mine'&&method==='GET'){
   const rows=await sql`SELECT l.*,u.name owner_name,u.role owner_role,u.verified FROM listings l JOIN users u ON u.id=l.owner_id WHERE l.owner_id=${user.id} ORDER BY l.created_at DESC LIMIT 200`;return reply({items:rows.map(listing)});
  }
  if(action==='listings'&&method==='POST'){
    if(!user.phone_verified||!user.onboarding_complete)fail(400,'Avval Telegram orqali telefonni tasdiqlab, profilingizni yakunlang.');const b=listingSchema.parse(await readBody(req));
   if(b.kind==='truck'&&user.role==='shipper'||b.kind==='cargo'&&user.role==='driver')fail(403,'Profil rolini moslang: yuk egasi yuk, haydovchi transport, dispetcher ikkalasini joylaydi.');
   const existing=await sql`SELECT * FROM listings WHERE id=${b.id}`;if(existing.length){if(existing[0].owner_id!==user.id)fail(409,'E’lon identifikatori band.');return reply({item:listing(existing[0])});}
   const when=new Date(b.departure).getTime();if(when<Date.now()-3600000||when>Date.now()+30*86400000)fail(400,'Jo‘nash vaqti hozirdan keyingi 30 kun ichida bo‘lsin.');
    const r=await road(b.pickup,b.dropoff);const expiry=new Date(when+48*3600000).toISOString();
   const rows=await sql`INSERT INTO listings(id,owner_id,kind,title,origin,destination,pickup,dropoff,position,route,route_kind,distance_km,weight,volume,length,free_weight,free_volume,free_length,body,vehicle,payment,payment_term,price,departure,expires_at,dogruz,urgent,description,plate,loading,temp_min,temp_max) VALUES(${b.id},${user.id},${b.kind},${b.title},${b.origin},${b.destination},${JSON.stringify(b.pickup)}::jsonb,${JSON.stringify(b.dropoff)}::jsonb,${JSON.stringify(b.pickup)}::jsonb,${JSON.stringify(r.route)}::jsonb,${r.route_kind},${r.distance_km},${b.weight},${b.volume},${b.length},${b.weight},${b.volume},${b.length},${b.body},${b.vehicle},${b.payment},${b.payment_term},${b.price},${b.departure},${expiry},${b.dogruz},${b.urgent},${b.description},${b.plate},${b.loading},${b.temp_min},${b.temp_max}) ON CONFLICT(id) DO NOTHING RETURNING *`;
   if(!rows.length)fail(409,'E’lon allaqachon yozilgan. Ro‘yxatni yangilang.');return reply({item:listing(rows[0])},201);
  }
  if(action==='close'&&method==='POST'){const b=z.object({id:z.uuid()}).parse(await readBody(req));await sql`SELECT close_listing(${b.id},${user.id})`;return reply({ok:true});}
  if(action==='contact'&&method==='GET'){
   await limit(sql,'contact:'+user.id,40,3600);const id=uid(url.searchParams.get('id'));const rows=await sql`SELECT u.phone,u.name FROM listings l JOIN users u ON u.id=l.owner_id WHERE l.id=${id} AND NOT u.suspended AND (l.status='active' AND l.expires_at>now() OR l.owner_id=${user.id} OR EXISTS(SELECT 1 FROM bookings b JOIN listings c ON c.id=b.cargo_id JOIN listings t ON t.id=b.truck_id WHERE (c.id=l.id OR t.id=l.id) AND ${user.id} IN(c.owner_id,t.owner_id)))`;if(!rows.length)fail(404,'E’lon topilmadi.');return reply(rows[0]);
  }
  if(action==='matches'&&method==='GET'){
   const id=uid(url.searchParams.get('id'));const ts=await sql`SELECT * FROM listings WHERE id=${id} AND kind='truck' AND status='active'`;if(!ts.length)fail(404,'Reys topilmadi.');const truck=listing(ts[0]);
   const rows=await sql`SELECT c.*,u.name owner_name,u.role owner_role,u.verified FROM listings c JOIN users u ON u.id=c.owner_id JOIN listings t ON t.id=${id} WHERE c.kind='cargo' AND c.status='active' AND c.expires_at>now() AND NOT u.suspended AND c.owner_id<>t.owner_id AND c.weight<=t.free_weight AND c.volume<=t.free_volume AND c.length<=t.free_length AND ST_DWithin(c.pickup_geom::geography,t.route_geom::geography,15000) AND ST_DWithin(c.dropoff_geom::geography,t.route_geom::geography,15000) ORDER BY c.created_at DESC LIMIT 200`;
   const items=rows.map(listing).map(c=>matchCargo(truck,c)).filter((m):m is NonNullable<typeof m>=>!!m).sort((a,b)=>b.cargo.price/Math.max(b.detour,1)-a.cargo.price/Math.max(a.detour,1));
   const back=await sql`SELECT c.*,u.name owner_name,u.role owner_role,u.verified FROM listings c JOIN users u ON u.id=c.owner_id JOIN listings t ON t.id=${id} WHERE c.kind='cargo' AND c.status='active' AND c.expires_at>now() AND NOT u.suspended AND c.owner_id<>t.owner_id AND c.body=t.body AND c.payment=t.payment AND c.weight<=t.weight AND c.volume<=t.volume AND c.length<=t.length AND c.departure>=t.departure AND ST_DWithin(c.pickup_geom::geography,t.dropoff_geom::geography,30000) AND ST_DWithin(c.dropoff_geom::geography,t.pickup_geom::geography,50000) LIMIT 10`;
   return reply({items:items.slice(0,20),backhaul:back.map(listing)});
  }
  if(action==='bookings'&&method==='GET'){
   const rows=await sql`SELECT b.*,c.owner_id cargo_owner,t.owner_id truck_owner,c.title cargo_title,c.origin,c.destination,c.price,t.title truck_title,EXISTS(SELECT 1 FROM reviews r WHERE r.booking_id=b.id AND r.author_id=${user.id}) reviewed FROM bookings b JOIN listings c ON c.id=b.cargo_id JOIN listings t ON t.id=b.truck_id WHERE ${user.id} IN(c.owner_id,t.owner_id) ORDER BY b.created_at DESC LIMIT 200`;return reply({items:rows});
  }
  if(action==='bookings'&&method==='POST'){
   const b=z.object({id:z.uuid(),cargo_id:z.uuid(),truck_id:z.uuid()}).parse(await readBody(req));const rows=await sql`SELECT offer_booking(${b.id},${user.id},${b.cargo_id},${b.truck_id}) item`;return reply(rows[0],201);
  }
  if(action==='bookings'&&method==='PATCH'){
   const b=z.object({id:z.uuid(),status:z.enum(['accepted','loaded','delivered','cancelled']),event_id:z.uuid()}).parse(await readBody(req));const rows=await sql`SELECT change_booking(${b.id},${user.id},${b.status},${b.event_id}) item`;return reply(rows[0]);
  }
  if(action==='gps'&&method==='POST'){
   const b=z.object({id:z.uuid(),point:pointSchema,recorded_at:z.iso.datetime({offset:true})}).parse(await readBody(req));const at=new Date(b.recorded_at).getTime();if(at>Date.now()+30000||at<Date.now()-6*3600000)fail(400,'GPS vaqti eskirgan.');
   const rows=await sql`UPDATE listings SET position=${JSON.stringify(b.point)}::jsonb,gps_at=${b.recorded_at},updated_at=now() WHERE id=${b.id} AND owner_id=${user.id} AND kind='truck' AND status='active' AND expires_at>now() AND EXISTS(SELECT 1 FROM users WHERE id=${user.id} AND tracking_trip=${b.id}) AND (gps_at IS NULL OR gps_at<${b.recorded_at}::timestamptz) RETURNING id`;return reply({ok:true,updated:!!rows.length});
  }
  if(action==='tracking'&&method==='POST'){
   const b=z.object({id:z.uuid().nullable()}).parse(await readBody(req));if(b.id){const rows=await sql`SELECT id FROM listings WHERE id=${b.id} AND owner_id=${user.id} AND kind='truck' AND status='active' AND expires_at>now()`;if(!rows.length)fail(404,'Faol reys topilmadi.');}
   await sql`UPDATE users SET tracking_trip=${b.id} WHERE id=${user.id}`;return reply({ok:true});
  }
  if(action==='reviews'&&method==='POST'){
   const b=z.object({booking_id:z.uuid(),rating:z.number().int().min(1).max(5),comment:z.string().trim().max(1000)}).parse(await readBody(req));
   const rows=await sql`INSERT INTO reviews(booking_id,author_id,target_id,rating,comment) SELECT b.id,${user.id},CASE WHEN c.owner_id=${user.id} THEN t.owner_id ELSE c.owner_id END,${b.rating},${b.comment} FROM bookings b JOIN listings c ON c.id=b.cargo_id JOIN listings t ON t.id=b.truck_id WHERE b.id=${b.booking_id} AND b.status='delivered' AND ${user.id} IN(c.owner_id,t.owner_id) ON CONFLICT DO NOTHING RETURNING booking_id`;if(!rows.length)fail(409,'Baholash uchun yetkazilgan reys kerak yoki baho avval berilgan.');return reply({ok:true});
  }
  if(action==='reports'&&method==='POST'){
   const b=z.object({listing_id:z.uuid(),reason:z.string().trim().min(10).max(1500)}).parse(await readBody(req));await limit(sql,'reports:'+user.id,5,3600);await sql`INSERT INTO reports(author_id,listing_id,reason) VALUES(${user.id},${b.listing_id},${b.reason})`;return reply({ok:true});
  }
  if(action==='admin-bot'&&method==='POST'){
   if(!user.admin)fail(403,'Administrator huquqi kerak.');
    telegramSetup=null;const configured=await configureTelegramBot();const info=await telegramCall<{url:string;pending_update_count:number;last_error_message?:string}>('getWebhookInfo',{});
    return reply({ok:true,...configured,pending:info.pending_update_count,lastError:info.last_error_message||null});
  }
  if(action==='admin'){
   if(!user.admin)fail(403,'Administrator huquqi kerak.');
   if(method==='GET'){const [users,reports]=await Promise.all([sql`SELECT id,name,role,verified,suspended,created_at FROM users ORDER BY created_at DESC LIMIT 100`,sql`SELECT r.*,l.title FROM reports r JOIN listings l ON l.id=r.listing_id WHERE NOT r.resolved ORDER BY r.created_at DESC LIMIT 100`]);return reply({users,reports});}
   if(method==='PATCH'){const b=z.object({type:z.enum(['verify','suspend','resolve']),id:z.uuid(),value:z.boolean()}).parse(await readBody(req));if(b.type==='verify')await sql`UPDATE users SET verified=${b.value} WHERE id=${b.id}`;if(b.type==='suspend'){if(b.id===user.id)fail(400,'O‘zingizni bloklay olmaysiz.');await sql`UPDATE users SET suspended=${b.value} WHERE id=${b.id} AND NOT admin`;}if(b.type==='resolve')await sql`UPDATE reports SET resolved=${b.value} WHERE id=${b.id}`;return reply({ok:true});}
  }
  fail(404,'API amali topilmadi.');
 }catch(e){
  if(e instanceof HttpError)return reply({error:e.message},e.status);
  if(e instanceof z.ZodError)return reply({error:e.issues.map(i=>`${i.path.join('.')}: ${i.message}`).join('; ')},400);
  if(e instanceof SyntaxError)return reply({error:'JSON formati noto‘g‘ri.'},400);
  const msg=e instanceof Error?e.message:'';const known:Record<string,string>={CAPACITY:'Mashinaning bo‘sh sig‘imi yetarli emas.',FORBIDDEN:'Bu amal uchun ruxsat yo‘q.',CONFLICT:'Holat o‘zgargan. Ma’lumotlarni yangilang.',UNAVAILABLE:'E’lon band, yopilgan yoki muddati tugagan.',NOT_FOUND:'Ma’lumot topilmadi.',INCOMPATIBLE:'Kuzov, yuklash usuli, harorat yoki to‘lov shakli mos emas.',ACTIVE_BOOKING:'Avval faol buyurtmalarni yakunlang yoki bekor qiling.'};
  const key=Object.keys(known).find(k=>msg.includes(k));if(key)return reply({error:known[key]},409);
  if(['42P01','42703'].includes(String((e as {code?:string}).code||'')))return reply({error:'Neon baza sxemasi eski. GitHub Actions’dagi Neon database migratsiyasini ishga tushiring.'},503);
  if((e as {code?:string}).code==='23514'&&msg.includes('telegram_states'))return reply({error:'Telegram bot holati uchun 003 migratsiya bajarilmagan.'},503);
  if((e as {code?:string}).code==='23505')return reply({error:'Bunday taklif yoki yozuv allaqachon mavjud.'},409);
  console.error('API failure',{action,code:(e as {code?:string}).code||'INTERNAL',message:msg.slice(0,400)});return reply({error:'Serverda xatolik. Baza sozlamalari va server logini tekshiring.'},500);
 }
}

export default handler;
