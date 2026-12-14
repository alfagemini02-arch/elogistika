import Dexie, { type EntityTable } from 'dexie';
import type { Listing, User } from './domain';
export class ApiError extends Error { constructor(public status:number,message:string,public code?:string,public reason?:string){super(message);} }
export function getToken(){return sessionStorage.getItem('yolyuk-token');}
function mobileBridge(payload:Record<string,unknown>){try{window.FlutterBridge?.postMessage(JSON.stringify(payload));}catch{}}
export function startNativeTracking(uploadUrl:string,token:string,listingId:string){mobileBridge({type:'tracking-start',uploadUrl,token,listingId});}
export function stopNativeTracking(){mobileBridge({type:'tracking-stop'});}
let browserTrackingWatch:number|undefined;
export function startBrowserTracking(uploadUrl:string,token:string,onError?:(message:string)=>void){
 stopBrowserTracking();
 if(!navigator.geolocation){onError?.("Qurilmada GPS xizmati mavjud emas.");return false;}
 browserTrackingWatch=navigator.geolocation.watchPosition(position=>{
  const body={lat:position.coords.latitude,lng:position.coords.longitude,accuracy:position.coords.accuracy,speed:position.coords.speed,heading:position.coords.heading,recorded_at:new Date(position.timestamp).toISOString()};
  void fetch(uploadUrl,{method:'POST',headers:{'Content-Type':'application/json','X-Tracking-Token':token},body:JSON.stringify(body),keepalive:true}).catch(()=>undefined);
 },error=>onError?.(error.code===1?'GPS ruxsatini bering.':'Joylashuvni aniqlab bo\'lmadi.'),{enableHighAccuracy:true,maximumAge:15000,timeout:30000});
 return true;
}
export function stopBrowserTracking(){if(browserTrackingWatch!==undefined){navigator.geolocation.clearWatch(browserTrackingWatch);browserTrackingWatch=undefined;}}
export function saveAuth(token:string){sessionStorage.setItem('yolyuk-token',token);mobileBridge({type:'auth-token',token});}
export function getAdminToken(){return sessionStorage.getItem('elogistika-admin-token');}
export function saveAdminAuth(token:string){sessionStorage.setItem('elogistika-admin-token',token);}
export function clearAdminAuth(){sessionStorage.removeItem('elogistika-admin-token');}
export async function api<T>(action:string,method='GET',body?:unknown,params:Record<string,string>={},signal?:AbortSignal):Promise<T>{
 const query=new URLSearchParams({action,...params});const token=method==='GET'&&['listings','listing','config'].includes(action)?null:getToken();
 const res=await fetch(`/api?${query}`,{method,headers:{...(method!=='GET'?{'Content-Type':'application/json'}:{}),...(token?{Authorization:`Bearer ${token}`}:{})},body:body===undefined?undefined:JSON.stringify(body),signal:signal?AbortSignal.any([signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000)});
 const data=await res.json().catch(()=>({error:'Server javobi o‘qilmadi. Vercel API sozlamasini tekshiring.'}));
 if(!res.ok)throw new ApiError(res.status,data.error||'So‘rov bajarilmadi.',data.code,data.reason);return data;
}
export async function adminApi<T>(action:string,method='GET',body?:unknown,params:Record<string,string>={}):Promise<T>{
 const query=new URLSearchParams({action,...params});const token=getAdminToken();
 const res=await fetch(`/api?${query}`,{method,headers:{...(method!=='GET'?{'Content-Type':'application/json'}:{}),...(token?{'X-Admin-Token':token}:{})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
 const data=await res.json().catch(()=>({error:'Admin API javobi o‘qilmadi.'}));
 if(!res.ok)throw new ApiError(res.status,data.error||'Admin so‘rovi bajarilmadi.',data.code,data.reason);return data;
}
type QueueItem={id:string;userId:string;action:'bookings'|'gps'|'trip-update';method:string;body:unknown;created:number;error?:string;attempts:number;retryAt:number};
const db=new Dexie('yolyuk-offline') as Dexie & { outbox:EntityTable<QueueItem,'id'>; cache:EntityTable<{key:string;items:Listing[];demo:boolean;at:number},'key'> };
db.version(1).stores({outbox:'id,userId,created',cache:'key'});
db.version(2).stores({outbox:'id,userId,created',cache:'key,at'}).upgrade(tx=>tx.table('cache').clear());
export async function cacheListings(items:Listing[],demo:boolean,key='public'){
 try{
  await db.cache.put({key,items,demo,at:Date.now()});
  await db.cache.orderBy('at').reverse().offset(24).delete();
 }catch{}
}
export async function cachedListings(key='public'){
 try{
  const entry=await db.cache.get(key);
  return entry&&Date.now()-entry.at<24*3600000?entry:undefined;
 }catch{return undefined;}
}
export async function queueAction(userId:string,action:QueueItem['action'],body:unknown){
 const b=body as {event_id?:string;id?:string};const id=b.event_id||crypto.randomUUID();
 if(action==='gps')await db.outbox.where('userId').equals(userId).filter(v=>v.action==='gps'&&(v.body as {id:string}).id===b.id).delete();
 await db.outbox.put({id,userId,action,method:action==='bookings'?'PATCH':'POST',body,created:Date.now(),attempts:0,retryAt:0});
 window.dispatchEvent(new Event('queuechange'));
}
let syncing=false;
export async function flushQueue(user:User){
 if(syncing||!navigator.onLine||!getToken())return;syncing=true;
 try{const rows=await db.outbox.where('userId').equals(user.id).sortBy('created');for(const row of rows){
  if(row.error||row.retryAt>Date.now())continue;
  try{
   await api(row.action,row.method,row.body);await db.outbox.delete(row.id);
   if(row.action!=='gps')window.dispatchEvent(new Event('dispatch-synced'));
  }
  catch(e){if(e instanceof ApiError&&e.status===401)break;
   if(e instanceof ApiError&&e.status<500&&e.status!==429){await db.outbox.update(row.id,{error:e.message});}
   else{const attempts=row.attempts+1;await db.outbox.update(row.id,{attempts,retryAt:Date.now()+Math.min(300000,2000*2**attempts)});break;}
  }
 }}finally{syncing=false;window.dispatchEvent(new Event('queuechange'));}
}
export async function queueItems(userId:string){try{return await db.outbox.where('userId').equals(userId).sortBy('created');}catch{return [];}}
export async function discardQueue(id:string){await db.outbox.delete(id);window.dispatchEvent(new Event('queuechange'));}
export async function clearAuth(){
 sessionStorage.removeItem('yolyuk-token');
 mobileBridge({type:'auth-clear'});
 sessionStorage.removeItem('elogistika-offline-user');
 for(let i=sessionStorage.length-1;i>=0;i--){
  const key=sessionStorage.key(i);
  if(key&&(key.startsWith('elogistika-trip:')||key.startsWith('elogistika-bookings:')))sessionStorage.removeItem(key);
 }
}
export type TelegramApp={initData:string;isVersionAtLeast?:(version:string)=>boolean;ready:()=>void;expand:()=>void;colorScheme?:'dark'|'light';disableVerticalSwipes?:()=>void;enableVerticalSwipes?:()=>void;openTelegramLink?:(url:string)=>void;requestContact?:(cb:(ok:boolean)=>void)=>void;HapticFeedback?:{selectionChanged:()=>void};BackButton?:{show:()=>void;hide:()=>void;onClick:(cb:()=>void)=>void;offClick:(cb:()=>void)=>void}};
declare global {interface Window{Telegram?:{WebApp?:TelegramApp};FlutterBridge?:{postMessage:(message:string)=>void};__ELOGISTIKA_MOBILE__?:boolean}}
export function telegram(){return window.Telegram?.WebApp;}
