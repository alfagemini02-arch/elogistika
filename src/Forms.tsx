import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { X, ChevronLeft, ChevronRight, Package, Truck, Check, MapPin, ShieldCheck, LogIn, ExternalLink, Phone, KeyRound, Route, Wallet, SlidersHorizontal, ChevronDown, CalendarDays, Send } from 'lucide-react';
import { cities, bodies, vehicles, payments, roles, profileSchema, listingSchema, listingStops, handlingSchema, privateHandlingSchema, money, distance, lotPeak, cargoLotSchema, stopSchema, routeGuideSchema, routePointsFromStops, type CargoLot, type Listing, type Preferences, type RouteGuide, type User } from './domain';
import { type Asset } from './workflow';
import { proofImage } from './TripTools';
import CargoLots from './CargoLots';
import RouteEditor, { type Stop } from './RouteEditor';
import { type RoadRoute } from './roadRoute';
import { api, saveAuth, telegram } from './client';
import { bindTelegramBackButton } from './telegram';
import { departureISO, draftLotSchema, listingError, localDateInput, remapCargoLots, restoreDraftFields, routeKey } from './listingDraft';
import { DetourEstimate, HandlingFields, makeHandlingDraft, QuoteFields, readHandling, readQuote } from './TripTools';
import { parseListingText } from './listingText';
export function Modal({title,onClose,children,wide=false,dismissible=true}:{title:string;onClose:()=>void;children:ReactNode;wide?:boolean;dismissible?:boolean}){
 const ref=useRef<HTMLDialogElement>(null),closeRef=useRef(onClose);closeRef.current=onClose;
 useEffect(()=>{const dialog=ref.current;dialog?.showModal();return()=>dialog?.close();},[]);
 useEffect(()=>{
  return bindTelegramBackButton(telegram(),()=>closeRef.current(),dismissible);
 },[dismissible]);
 return <dialog ref={ref} className={`modal ${wide?'wide':''}`} onCancel={e=>{e.preventDefault();if(dismissible)onClose();}} onClick={e=>{if(dismissible&&e.target===e.currentTarget)onClose();}}><div className="modal-head"><h2>{title}</h2>{dismissible&&<button className="icon-button" onClick={onClose} aria-label="Yopish"><X size={21}/></button>}</div><div className="modal-body">{children}</div></dialog>;
}
export function Field({label,children,hint,icon}:{label:string;children:ReactNode;hint?:string;icon?:ReactNode}){return <label className="field"><span>{icon}{label}</span>{children}{hint&&<small>{hint}</small>}</label>;}
export function ErrorText({error}:{error:string}){return error?<div className="form-error" role="alert">{error}</div>:null;}
export function AuthForm({onAuth,demo,testLoginEnabled=false}:{onAuth:(u:User)=>void;demo:boolean;testLoginEnabled?:boolean}){
 const [mode,setMode]=useState<'login'|'register'|'reset'>('login'),[error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[challenge,setChallenge]=useState<{kind:'register'|'reset';id:string;botUrl?:string;expiresAt:string}|null>(null);
 const changeMode=(next:'login'|'register'|'reset')=>{setMode(next);setChallenge(null);setError('');setMessage('');};
 const openBot=()=>{if(!challenge?.botUrl)return;const tg=telegram();if(tg?.openTelegramLink)tg.openTelegramLink(challenge.botUrl);else window.open(challenge.botUrl,'_blank','noopener,noreferrer');};
 if(String(mode)==='login')return <><div className="auth-intro"><span className="feature-icon"><LogIn/></span><h3>Yo'lingiz shu yerdan boshlanadi</h3><p>Telegram Mini App sizni avtomatik taniydi. Brauzerda telefon va parol bilan kiring.</p></div><div className="segmented"><button type="button" className="active">Kirish</button><button type="button" onClick={()=>changeMode('register')}>Ro'yxatdan o'tish</button></div><form onSubmit={submit} className="form-stack">{message&&<div className="notice">{message}</div>}<Field label={testLoginEnabled?'Telefon yoki login':'Telefon'}><input name="login" type="text" autoComplete="username" required minLength={3} maxLength={40} placeholder={testLoginEnabled?'+998901234567 yoki user':'+998901234567'}/></Field><Field label="Parol"><input name="password" type="password" autoComplete="current-password" required minLength={testLoginEnabled?4:8} maxLength={128}/></Field><ErrorText error={error}/><button className="primary full" disabled={busy}>{busy?'Kutilmoqda:':'Hisobga kirish'}</button><button type="button" className="text-button" onClick={()=>changeMode('reset')}>Parolni unutdingizmi?</button></form></>;
 async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();setError('');if(demo){setError('Hozir namuna rejimi. Hisob ochish uchun avval Neon bazasini ulang.');return;}setBusy(true);const f=new FormData(e.currentTarget);try{
  if(challenge?.kind==='reset'){const next=String(f.get('password')||''),confirm=String(f.get('confirm')||'');if(next!==confirm)throw new Error('Yangi parollar bir xil emas.');await api('auth','POST',{mode:'reset-complete',challengeId:challenge.id,code:f.get('code'),password:next});changeMode('login');setMessage('Parol yangilandi. Endi yangi parol bilan kiring.');return;}
  if(challenge?.kind==='register'){const r=await api<{token:string;user:User}>('auth','POST',{mode:'register-verify',challengeId:challenge.id,code:f.get('code')});saveAuth(r.token);onAuth(r.user);return;}
  if(mode==='reset'){const r=await api<{resetId:string;expiresAt:string;message:string}>('auth','POST',{mode:'reset-start',phone:f.get('phone')});setChallenge({kind:'reset',id:r.resetId,expiresAt:r.expiresAt});setMessage(r.message);return;}
  if(mode==='register'){const r=await api<{challengeId:string;botUrl:string;expiresAt:string}>('auth','POST',{mode:'register-start',name:f.get('name'),phone:f.get('phone'),password:f.get('password')});setChallenge({kind:'register',id:r.challengeId,botUrl:r.botUrl,expiresAt:r.expiresAt});return;}
   const r=await api<{token:string;user:User}>('auth','POST',{mode:'login',login:f.get('login')||f.get('phone'),password:f.get('password')});saveAuth(r.token);onAuth(r.user);
 }catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 if(Boolean(mode==='reset'||challenge)){return <><div className="auth-intro"><span className="feature-icon"><KeyRound/></span><h3>{challenge?.kind==='register'?'Telefonni tasdiqlash':'Parolni xavfsiz tiklash'}</h3><p>{challenge?.kind==='register'?'Bot bergan kod bilan ro‘yxatdan o‘tishni yakunlang.':'Kod faqat hisobingizga ulangan Telegram botga yuboriladi.'}</p></div><form onSubmit={submit} className="form-stack">{message&&<div className="notice">{message}</div>}{challenge?<><div className="notice">{challenge.kind==='register'?"Telegram botni oching, o'z kontaktingizni yuboring va bot bergan 6 xonali kodni kiriting.":'Telegram botga yuborilgan 6 xonali kodni kiriting. Kod 10 daqiqa amal qiladi.'}</div>{challenge.botUrl&&<button type="button" className="secondary full" onClick={openBot}><ExternalLink size={17}/> Telegram botni ochish</button>}<Field label="Telegram tasdiqlash kodi"><input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6} required placeholder="123456"/></Field>{challenge.kind==='reset'&&<><Field label="Yangi parol" hint="Kamida 8 ta belgi, kamida bitta harf va bitta raqam."><input name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={128}/></Field><Field label="Yangi parolni takrorlang"><input name="confirm" type="password" autoComplete="new-password" required minLength={8} maxLength={128}/></Field></>}</>:<Field label="Hisobga ulangan telefon"><input name="phone" type="tel" autoComplete="tel" required pattern="\+998[0-9]{9}" placeholder="+998901234567"/></Field>}<ErrorText error={error}/><button className="primary full" disabled={busy}>{busy?'Kutilmoqda:':challenge?.kind==='reset'?'Parolni yangilash':challenge?'Kodni tasdiqlash':'Tiklash kodini yuborish'}</button><button type="button" className="text-button" onClick={()=>changeMode('login')}>Kirishga qaytish</button></form></>}
 return <><div className="auth-intro"><span className="feature-icon"><LogIn/></span><h3>Yo‘lingiz shu yerdan boshlanadi</h3><p>Telefon Telegram orqali tasdiqlanadi. Email talab qilinmaydi.</p></div><div className="segmented"><button className={mode==='login'?'active':''} onClick={()=>changeMode('login')}>Kirish</button><button className={mode==='register'?'active':''} onClick={()=>changeMode('register')}>Ro‘yxatdan o‘tish</button></div><form onSubmit={submit} className="form-stack">{challenge?<><div className="notice">Telegram botni oching, o‘z kontaktingizni yuboring va bot bergan 6 xonali kodni shu yerga kiriting. Kod 10 daqiqa amal qiladi.</div><button type="button" className="secondary full" onClick={openBot}><ExternalLink size={17}/> Telegram botni ochish</button><Field label="Telegram tasdiqlash kodi"><input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6} required placeholder="123456"/></Field></>:<>{mode==='register'&&<Field label="Ism va familiya"><input name="name" required minLength={2} maxLength={80} autoComplete="name" placeholder="Jasurbek Aliyev"/></Field>}<Field label="Telefon"><input name="phone" type="tel" autoComplete="tel" required pattern="\+998[0-9]{9}" placeholder="+998901234567"/></Field><Field label="Parol" hint="Kamida 8 ta belgi."><input name="password" type="password" autoComplete={mode==='login'?'current-password':'new-password'} required minLength={8} maxLength={128}/></Field></>}<ErrorText error={error}/><button className="primary full" disabled={busy}>{busy?'Kutilmoqda…':challenge?'Kodni tasdiqlash':mode==='login'?'Hisobga kirish':'Telegram orqali tasdiqlash'}</button>{challenge&&<button type="button" className="text-button" onClick={()=>setChallenge(null)}>Telefon yoki ma’lumotlarni o‘zgartirish</button>}<p className="fine">Telegram Mini App ichida profilingiz imzolangan `initData` orqali avtomatik aniqlanadi. Telefon faqat o‘zingiz yuborgan Telegram kontakti bilan tasdiqlanadi.</p></form></>;
}
export function SetPasswordForm({onSaved}:{onSaved:(u:User)=>void}){
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 return <form className="form-stack" onSubmit={async e=>{e.preventDefault();setError('');const f=new FormData(e.currentTarget),next=String(f.get('next')||''),confirm=String(f.get('confirm')||'');if(next!==confirm){setError('Parollar bir xil emas.');return;}setBusy(true);try{const r=await api<{user:User}>('password','POST',{next});onSaved(r.user);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}><div className="auth-intro"><span className="feature-icon"><KeyRound/></span><h3>Brauzer orqali kirish parolini yarating</h3><p>Telegram Mini App sizni avtomatik taniydi. Keyinchalik oddiy brauzerdan telefon raqamingiz bilan kirish uchun parol o'rnating.</p></div><div className="notice">Bu qadam faqat bir marta ko'rsatiladi. Parol Telegram orqali avtomatik kirishga xalaqit bermaydi.</div><Field label="Yangi parol" hint="Kamida 8 ta belgi, kamida bitta harf va bitta raqam."><input name="next" type="password" autoComplete="new-password" minLength={8} maxLength={128} required autoFocus/></Field><Field label="Parolni takrorlang"><input name="confirm" type="password" autoComplete="new-password" minLength={8} maxLength={128} required/></Field><ErrorText error={error}/><button className="primary full" disabled={busy}>{busy?'Saqlanmoqda:':'Parolni saqlash va davom etish'}</button></form>;
}
export function ProfileForm({user,onSaved}:{user:User;onSaved:(u:User)=>void}){
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState(false),[waiting,setWaiting]=useState(false);
 async function refreshPhone(){for(let i=0;i<15;i++){await new Promise(resolve=>setTimeout(resolve,2000));try{const r=await api<{user:User}>('me');onSaved(r.user);if(r.user.phone_verified){setWaiting(false);return;}}catch{/* keyingi urinish */}}setWaiting(false);setError('Telefon hali tasdiqlanmadi. Bot chatidagi kontakt tugmasini bosing va qayta urinib ko‘ring.');}
 function requestPhone(){setError('');const tg=telegram();if(tg?.requestContact){setWaiting(true);tg.requestContact(ok=>{if(!ok){setWaiting(false);setError('Telegram’da telefon ulash bekor qilindi.');return;}void refreshPhone();});return;}const username=String(import.meta.env.VITE_TELEGRAM_BOT_USERNAME||'').replace(/^@/,'');if(username)window.open(`https://t.me/${username}`,'_blank','noopener,noreferrer');else setError('Telegram bot username Vercel’da sozlanmagan.');}
 async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();setBusy(true);setError('');const f=new FormData(e.currentTarget);try{const b=profileSchema.parse(Object.fromEntries(f));const r=await api<{user:User}>('profile','PATCH',b);onSaved(r.user);setSaved(true);}catch(e){setError(e instanceof Error?e.message:'Saqlanmadi.');}finally{setBusy(false);}}
 return <form className="form-stack" onSubmit={submit}><div className="profile-summary"><div className="avatar large">{user.name.charAt(0)||'Y'}</div><div><h3>{user.name}</h3><p>{user.verified?<><ShieldCheck size={16}/> Administrator tasdiqlagan</>:'Hali administrator tasdiqlamagan'}</p></div></div>{!user.onboarding_complete&&<div className="notice">Ro‘yxatdan o‘tishni yakunlash uchun telefoningizni Telegram orqali tasdiqlang, ism va rolingizni saqlang.</div>}<Field label="Ism va familiya"><input name="name" defaultValue={user.name} required minLength={2} maxLength={80}/></Field><Field label="Tasdiqlangan telefon" hint="Telefonni qo‘lda o‘zgartirib bo‘lmaydi; faqat o‘zingizning Telegram kontaktingiz qabul qilinadi."><div className="verified-phone"><input value={user.phone||'Hali tasdiqlanmagan'} readOnly aria-label="Tasdiqlangan telefon"/><button type="button" className="secondary" disabled={waiting} onClick={requestPhone}><Phone size={16}/>{waiting?'Kutilmoqda…':user.phone_verified?'Qayta tasdiqlash':'Telegram orqali tasdiqlash'}</button></div></Field><Field label="Sizning rolingiz"><select name="role" defaultValue={user.role}>{Object.entries(roles).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></Field><ErrorText error={error}/>{saved&&<p className="success"><Check size={16}/> Profil saqlandi</p>}<button className="primary full" disabled={busy||!user.phone_verified}>{busy?'Saqlanmoqda…':'Ro‘yxatdan o‘tishni yakunlash'}</button></form>;
}
const localDate=()=>localDateInput(new Date(Date.now()+3600000));
const listingSteps=[
 {label:'Yo‘nalish',icon:Route},
 {label:'Yuk yoki transport',icon:Package},
 {label:'To‘lov va tekshirish',icon:Wallet}
];
export function ListingForm({user,demo,seed,onCreated}:{user:User|null;demo:boolean;seed?:{item:Listing;reverse:boolean;edit?:boolean};onCreated:(item:Listing)=>void}){
 const source=seed?.item;
 const [stops,setStops]=useState<Stop[]>(()=>source?(seed?.reverse?[...listingStops(source)].reverse():listingStops(source)):[{label:'',point:cities.Toshkent,note:'',confirmed:false},{label:'',point:cities.Samarqand,note:'',confirmed:false}]);
 const [guides,setGuides]=useState<RouteGuide[]>(seed?.reverse?[]:source?.route_guides||[]);
 const [lots,setLots]=useState<CargoLot[]>(seed?.reverse?[]:source?.cargo_lots||[]);
 const [step,setStep]=useState(0),[kind,setKind]=useState<'cargo'|'truck'>(source?.kind||(user?.role==='driver'?'truck':'cargo'));
 const [draft,setDraft]=useState(()=>({
  title:source?.title||'',weight:String(source?.weight??''),
  volume:String(source?.volume??0),length:String(source?.length??0),
  body:source?.body||'tent',vehicle:source?.vehicle||(user?.role==='driver'?'fura':'isuzu'),
  payment:source?.payment||'cash',price:source?.price?String(source.price):'',
  payment_term:source?.payment_term||'Yuk tushirilganda',departure:seed?.edit&&source?localDateInput(new Date(source.departure)):localDate(),dogruz:source?.dogruz??true,
  urgent:false,description:source?.description||'',plate:source?.plate||'',loading:source?.loading||'rear',
  temp_min:source?.temp_min==null?'':String(source.temp_min),temp_max:source?.temp_max==null?'':String(source.temp_max),
  price_currency:source?.price_currency||'UZS',price_label:source?.price_label||'',vehicle_count:String(source?.vehicle_count||1),
  weight_scope:source?.weight_scope||'total',requirements:source?.requirements||{},source_text:source?.source_text||''
 }));
 const [handling,setHandling]=useState(()=>seed?.edit?makeHandlingDraft(source):({...makeHandlingDraft(source),pickup_until:'',drop_from:'',drop_until:''}));
 const [routePending,setRoutePending]=useState(false),[routeError,setRouteError]=useState(''),[routeAttempt,retryRoute]=useState(0);
 const [photos,setPhotos]=useState<string[]>(source?.photos||[]);
 const [garage,setGarage]=useState<Asset[]>([]);
 useEffect(()=>{if(user&&!demo)void api<{items:Asset[]}>('assets').then(r=>setGarage(r.items.filter(a=>a.kind==='vehicle'))).catch(()=>{});},[user?.id,demo]);
 const [presetLoading,setPresetLoading]=useState(false);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[routeReady,setRouteReady]=useState<string|null>(null),id=useRef(seed?.edit&&source?source.id:crypto.randomUUID());
 const [quickText,setQuickText]=useState(source?.source_text||''),[quickBusy,setQuickBusy]=useState(false);
 const [restored,setRestored]=useState(false),[notice,setNotice]=useState('');
 const submitting=useRef(false),formRef=useRef<HTMLFormElement>(null);
 const routeGeometry=useRef<RoadRoute|null>(null);
 const currentRouteKey=routeKey(routePointsFromStops(stops,guides));
 useEffect(()=>{
  if(step!==2||routeReady===currentRouteKey)return;
  let active=true;const controller=new AbortController();setRoutePending(true);setRouteError('');
  const points=routePointsFromStops(stops,guides);
  const request=api<{routes:RoadRoute[]}>('routes','POST',{points},{},controller.signal).then(result=>{
   if(!result.routes[0])throw new Error('Marshrut topilmadi.');
   return result.routes[0];
  });
  void request.then(route=>{
   if(active){routeGeometry.current=route;setRouteReady(currentRouteKey);setRoutePending(false);}
  }).catch(e=>{if(active){setRouteError((e as Error).message);setRoutePending(false);}});
  return()=>{active=false;controller.abort();};
 },[step,currentRouteKey,routeAttempt,routeReady]);
 useEffect(()=>{formRef.current?.closest('.modal-body')?.scrollTo({top:0});},[step]);
 useEffect(()=>{
  if(!user)return;
  if(seed){setRestored(true);return;}
  try{const raw=localStorage.getItem('elogistika-draft-'+user.id);if(raw){const saved=JSON.parse(raw);if(saved.handling&&typeof saved.handling==='object')setHandling(current=>restoreDraftFields(current,saved.handling));if(saved.draft&&typeof saved.draft==='object')setDraft(current=>restoreDraftFields(current,saved.draft));if(Array.isArray(saved.stops)&&saved.stops.length>=2&&saved.stops.length<=12&&saved.stops.every((stop:unknown)=>stopSchema.safeParse(stop).success))setStops(saved.stops);if(Array.isArray(saved.guides)&&saved.guides.length<=20&&saved.guides.every((guide:unknown)=>routeGuideSchema.safeParse(guide).success))setGuides(saved.guides);if(Array.isArray(saved.lots)&&saved.lots.length<=24&&saved.lots.every((lot:unknown)=>draftLotSchema.safeParse(lot).success))setLots(saved.lots);if((saved.kind==='cargo'&&user.role!=='driver')||(saved.kind==='truck'&&user.role!=='shipper'))setKind(saved.kind);}}catch{}
  setRestored(true);
 },[user?.id]);
 useEffect(()=>{if(restored&&!submitting.current&&user){try{localStorage.setItem('elogistika-draft-'+user.id,JSON.stringify({draft,stops,guides,kind,lots,handling}));}catch{}}},[draft,stops,guides,kind,lots,handling,user?.id,restored]);
 const update=(key:string,value:string|boolean)=>setDraft(d=>({...d,[key]:value}));
 const text=(key:keyof typeof draft,props:Record<string,unknown>={})=><input value={String(draft[key])} onChange={e=>update(key,e.target.value)} {...props}/>;
 const select=(key:keyof typeof draft,values:Record<string,string>)=><select value={String(draft[key])} onChange={e=>update(key,e.target.value)}>{Object.entries(values).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select>;
 function changeStops(next:Stop[]){
  const structural=next.length!==stops.length||(next.every(stop=>stops.includes(stop))&&next.some((stop,i)=>stop!==stops[i]));
  if(structural){
   setGuides([]);setRouteReady(null);
   setNotice('Bekatlar o‘zgardi. Yo‘nalish nuqtalarini va yuk partiyalarining ortish/tushirish bekatlarini tekshiring.');
   if(lots.length)setLots(current=>remapCargoLots(current,stops,next));
  }
  setStops(next);
 }
 async function resolveQuickPlace(label:string):Promise<Stop>{
  const known=Object.entries(cities).find(([name])=>name.toLocaleLowerCase('uz')===label.toLocaleLowerCase('uz'));
  if(known)return {label:known[0],point:known[1],note:'',confirmed:true};
  const result=await api<{items:Stop[]}>('geocode','GET',undefined,{q:label});
  if(!result.items[0])throw new Error(`${label} xaritada topilmadi. Uni xaritadan belgilang.`);
  return {...result.items[0],confirmed:true};
 }
 async function applyQuickText(){
  if(quickText.trim().length<8){setError("Telegram e'lon matnini kiriting.");return;}
  setQuickBusy(true);setError('');
  try{
   const parsed=parseListingText(quickText),nextStops:Stop[]=[];
   for(const label of [parsed.origin,...parsed.waypoints,parsed.destination].filter((value):value is string=>Boolean(value)))nextStops.push(await resolveQuickPlace(label));
   if(nextStops.length>=2)changeStops(nextStops);
   setDraft(current=>({...current,title:parsed.title||current.title,weight:parsed.weight?String(parsed.weight):current.weight,
    body:parsed.body||current.body,price:parsed.price?String(parsed.price):'',price_currency:parsed.currency||current.price_currency,
    price_label:parsed.price_label||'',vehicle_count:String(parsed.vehicle_count||1),payment_term:parsed.payment_term||current.payment_term,
    temp_min:parsed.temp_min==null?current.temp_min:String(parsed.temp_min),temp_max:parsed.temp_max==null?current.temp_max:String(parsed.temp_max),
    description:[parsed.customs_place?`Bojxona: ${parsed.customs_place}`:'',parsed.requirements.join(', ')].filter(Boolean).join('. ')||current.description,
    requirements:{items:parsed.requirements,customs_place:parsed.customs_place||''},source_text:parsed.source_text}));
   const missing=[nextStops.length<2?'A va B manzil':'',!parsed.title?'yuk nomi':'',!parsed.weight?'vazn':''].filter(Boolean);
   setNotice(missing.length?`Matn ajratildi. Faqat ${missing.join(', ')}ni to'ldiring.`:"Matn ajratildi. Ma'lumotlarni tekshirib davom eting.");
  }catch(e){setError((e as Error).message);}finally{setQuickBusy(false);}
 }
 async function applyVehicle(){
  if(presetLoading)return;
  setPresetLoading(true);setError('');
  try{
   const {preferences}=await api<{preferences:Preferences}>('preferences');
   if(!preferences.vehicle){setNotice('Saqlangan mashina yo‘q. Uni «E’lonlarim» bo‘limidagi transportdan saqlang.');return;}
   const v=preferences.vehicle;
   setDraft(current=>({...current,...v,weight:String(v.weight),volume:String(v.volume),length:String(v.length)}));
   setNotice('Mashina ma’lumotlari qo‘llandi. Shu reysda bo‘sh qolgan sig‘imni tekshiring.');
  }catch(e){setError((e as Error).message);}finally{setPresetLoading(false);}
 }
 function payload(detailsOnly=false){
  const fields=draft;
  const capacity=kind==='cargo'&&lots.length?lotPeak(lots,stops.length):{weight:Number(draft.weight),volume:Number(draft.volume),length:Number(draft.length)};
   const base=listingSchema.parse({...fields,...capacity,vehicle_count:Number(draft.vehicle_count||1),id:id.current,kind,origin:stops[0].label,destination:stops.at(-1)!.label,
   pickup:stops[0].point,dropoff:stops.at(-1)!.point,stops,route_geometry:routeGeometry.current?.route,route_guides:guides.length?guides:undefined,cargo_lots:kind==='cargo'&&lots.length?lots:undefined,
   price:detailsOnly?0:Number(draft.price||0),payment:detailsOnly?'cash':draft.payment,payment_term:detailsOnly?'Kelishiladi':draft.payment_term,description:detailsOnly?'':draft.description,departure:departureISO(draft.departure),temp_min:draft.body!=='ref'||draft.temp_min===''?null:Number(draft.temp_min),temp_max:draft.body!=='ref'||draft.temp_max===''?null:Number(draft.temp_max)});
  const extras=readHandling(handling,kind);
  return {...base,photos,revision:source?.revision??0,route_token:routeGeometry.current?.route_token,handling:handlingSchema.parse(extras.handling),private_handling:privateHandlingSchema.parse(extras.private_handling)};
 }
 async function submit(e:FormEvent){
  e.preventDefault();if(submitting.current)return;setError('');
  try{
   if(step<2){
    if(step===0){
     departureISO(draft.departure);
     if(draft.title.trim().length<3)throw new Error('E’lon nomi kamida 3 ta belgidan iborat bo‘lsin.');
     if(stops.some(stop=>stop.confirmed===false))throw new Error('Har bir manzilni qidiruvdan tanlang yoki xaritada belgilang.');
     stops.forEach(stop=>stopSchema.parse(stop));
     guides.forEach(guide=>routeGuideSchema.parse(guide));
     if(guides.some(guide=>guide.segment>=stops.length-1))throw new Error("Yo'lni burish nuqtasi mavjud bekatlar oralig'ida bo'lsin.");
     if(stops.slice(1).some((stop,i)=>distance(stops[i].point,stop.point)<.05))throw new Error('Ketma-ket bekatlarni xaritada alohida belgilang.');
     const routePoints=routePointsFromStops(stops,guides);if(routePoints.slice(1).some((point,i)=>distance(routePoints[i],point)<.05))throw new Error("Marshrut nuqtalarini xaritada kamida 50 metr farq bilan belgilang.");
     if(distance(stops[0].point,stops.at(-1)!.point)<1)throw new Error('Jo‘nash va manzil kamida 1 km farq qilsin.');
    }else payload(true);
    setStep(step+1);return;
   }
   if(demo)throw new Error('Demo rejimda e’lon saqlanmaydi. Neon bazasini ulang.');
   if(!user)throw new Error('E’lon berish uchun hisobingizga kiring.');
   submitting.current=true;setBusy(true);const {item}=await api<{item:Listing}>(seed?.edit?'listing-replace':'listings',seed?.edit?'PATCH':'POST',payload());
   try{localStorage.removeItem('elogistika-draft-'+user.id);}catch{}
   setRestored(false);onCreated(item);
  }catch(e){setError(listingError(e));}finally{submitting.current=false;setBusy(false);}
 }
 return <form ref={formRef} onSubmit={submit} className="listing-form"><fieldset disabled={busy} className="form-stack listing-fields">
 <ol className="listing-progress" aria-label="E’lon yaratish qadamlari">
  {listingSteps.map(({label,icon:Icon},index)=><li key={label} data-state={step===index?'active':step>index?'done':'next'} aria-current={step===index?'step':undefined}>
   <span className="listing-progress-icon">{step>index?<Check size={17}/>:<Icon size={17}/>}</span><span>{label}</span>
  </li>)}
 </ol>
 {step===2&&<div className="form-grid three simple-price-options"><Field label="Valyuta"><select value={String(draft.price_currency)} onChange={e=>update('price_currency',e.target.value)}><option value="UZS">so'm (UZS)</option><option value="USD">dollar (USD)</option><option value="EUR">yevro (EUR)</option><option value="RUB">rubl (RUB)</option><option value="KZT">tenge (KZT)</option></select></Field><Field label="Mashina soni">{text('vehicle_count',{type:'number',min:1,max:100,step:1})}</Field><Field label="Vazn hisobi"><select value={String(draft.weight_scope)} onChange={e=>update('weight_scope',e.target.value)}><option value="total">Jami vazn</option><option value="per_vehicle">Har bir mashinaga</option></select></Field></div>}
 <div className="listing-stage" key={step}>
 {step===0&&<details className="dispatch-disclosure quick-listing" open={!source}><summary>Telegramdagi tayyor e'lon matnidan to'ldirish</summary><div><textarea rows={6} value={quickText} onChange={e=>setQuickText(e.target.value)} maxLength={6000} placeholder={"Masalan:\n🇺🇿 Namangan ➜ 🇦🇿 Baku\n📦 Yuk: yong'oq · 22 tonna\n🚛 1 ta tent kerak\n💰 Fraxt: 4800 USD"}/><button type="button" className="secondary full" disabled={quickBusy} onClick={()=>void applyQuickText()}>{quickBusy?'Manzillar topilmoqda…':"Matndan avtomatik to'ldirish"}</button><small>Topilgan ma'lumotlar formaga tushadi. Yetishmagan qismini o'zingiz to'ldirasiz.</small></div></details>}
 {step===0&&<><div className="segmented"><button type="button" disabled={user?.role==='driver'} className={kind==='cargo'?'active':''} onClick={()=>setKind('cargo')}><Package size={19}/> Yuk beraman</button><button type="button" disabled={user?.role==='shipper'} className={kind==='truck'?'active':''} onClick={()=>{if(kind==='truck')return;setKind('truck');update('weight','');update('volume','');update('length','');update('vehicle','fura');}}> <Truck size={19}/> Mashinam bor</button></div><Field label={kind==='cargo'?'Yuk nomi':'Transport nomi'}>{text('title',{required:true,minLength:3,maxLength:120,placeholder:kind==='cargo'?'Masalan, qadoqlangan mebel':'Masalan, MAN TGX — 20 tonna'})}</Field><Field label="Jo‘nash yoki yuk tayyor bo‘lish vaqti" icon={<CalendarDays size={15}/>} hint="Vaqt qurilmangizning mahalliy vaqtida kiritiladi.">{text('departure',{type:'datetime-local',required:true})}</Field>{kind==='truck'&&user&&!demo&&<button type="button" className="text-button" disabled={presetLoading} onClick={()=>void applyVehicle()}><Truck size={16}/> Saqlangan mashinani qo‘llash</button>}{kind==='truck'&&garage.length>0&&<Field label="Garajdan mashinani tanlash"><select defaultValue="" onChange={e=>{const a=garage.find(a=>a.id===e.target.value);if(a?.kind==='vehicle')setDraft(d=>({...d,...a.data,weight:String(a.data.weight),volume:String(a.data.volume),length:String(a.data.length)}));}}><option value="">Mashina tanlang</option>{garage.map(a=><option key={a.id} value={a.id}>{a.data.title}</option>)}</select></Field>}<HandlingFields value={handling} onChange={setHandling} kind={kind} part="time"/><RouteEditor initialRoute={routeReady===currentRouteKey?routeGeometry.current??undefined:undefined} stops={stops} onChange={changeStops} guides={guides} onGuidesChange={setGuides} demo={demo} onReadyChange={(key,road)=>{setRouteReady(key);routeGeometry.current=road||null;}}/>{notice&&<p className="notice" role="status">{notice}</p>}</>}
 {step===1&&<><p className="muted">{kind==='truck'?'Hozir yuk olishga ajratilgan bo‘sh sig‘imni kiriting. Har bir yo‘l segmentidagi band yuklar alohida hisoblanadi.':'Yukning haqiqiy vazni va egallaydigan joyini kiriting.'}</p><HandlingFields value={handling} onChange={setHandling} kind={kind} part="cargo"/>{kind==='cargo'&&<label className="check"><input type="checkbox" checked={lots.length>0} onChange={e=>setLots(e.target.checked?[{title:draft.title||'Yuk partiyasi',pickup_stop:0,dropoff_stop:stops.length-1,weight:Number(draft.weight),volume:Number(draft.volume),length:Number(draft.length)}]:[])}/> Yukni bir nechta bekatda ortish yoki tushirish</label>}
 {kind==='cargo'&&!lots.length&&<PackageCalculator onApply={(weight,volume,length)=>setDraft(d=>({...d,weight:String(weight),volume:String(volume),length:String(length)}))}/>}
 {kind==='cargo'&&lots.length?<CargoLots lots={lots} stops={stops} onChange={setLots}/>:(<div className="form-grid three"><Field label="Vazn, tonna">{text('weight',{type:'number',min:.01,max:100,step:.01,required:true})}</Field><Field label="Hajm, m³ (ixtiyoriy)" hint="Bilmasangiz 0 qoldiring.">{text('volume',{type:'number',min:0,max:300,step:.01})}</Field><Field label="Uzunlik, m (ixtiyoriy)" hint="Bilmasangiz 0 qoldiring.">{text('length',{type:'number',min:0,max:30,step:.01})}</Field></div>)}
 <div className="form-grid"><Field label="Kuzov turi">{select('body',bodies)}</Field><Field label="Transport turi" hint="Turini o‘zgartirsangiz haqiqiy sig‘imni qayta tekshiring.">{select('vehicle',vehicles)}</Field></div>{draft.body==='ref'&&<div className="form-grid"><Field label="Minimal harorat, °C">{text('temp_min',{type:'number',min:-40,max:40,required:true})}</Field><Field label="Maksimal harorat, °C">{text('temp_max',{type:'number',min:-40,max:40,required:true})}</Field></div>}<div className="workflow-section"><Field label="Yuk / transport rasmlari (3 tagacha)"><input type="file" accept="image/jpeg,image/png,image/webp" disabled={photos.length>=3} onChange={async e=>{const file=e.target.files?.[0];if(!file)return;const f=new FormData();f.set('photo',file);try{const image=await proofImage(f);if(image)setPhotos(p=>[...p,image].slice(0,3));}catch(e){setError((e as Error).message);}}}/></Field><div className="photo-grid">{photos.map((photo,i)=><div key={i}><img src={photo} alt={'E’lon rasmi '+(i+1)}/><button type="button" className="text-button" onClick={()=>setPhotos(p=>p.filter((_,n)=>n!==i))}>Olib tashlash</button></div>)}</div></div><details className="listing-options"><summary><SlidersHorizontal size={16}/> Qo‘shimcha sozlamalar <ChevronDown size={16}/></summary><div><Field label="Yuklash usuli">{select('loading',{rear:'Orqadan',side:'Yondan',top:'Tepadan'})}</Field>{kind==='truck'&&<Field label="Davlat raqami">{text('plate',{maxLength:20,placeholder:'01 A 123 BC'})}</Field>}<label className="check"><input type="checkbox" checked={draft.dogruz} onChange={e=>update('dogruz',e.target.checked)}/>{kind==='truck'?'Yo‘l-yo‘lakay qo‘shimcha yuk olaman':'Dogruz sifatida yuborish mumkin'}</label></div></details></>}
 {step===2&&<><div className="route-summary"><MapPin size={20}/><span>{stops[0].label} <span className="muted">→</span> {stops.at(-1)!.label}<small>{draft.title} · {kind==='cargo'&&lots.length?lotPeak(lots,stops.length).weight:draft.weight} t · {stops.length} ta bekat {routeReady===currentRouteKey&&routeGeometry.current?` · ${routeGeometry.current.distance_km} km`:null}</small></span></div>{routePending&&<p className="fine" role="status">Yo‘l hisoblanmoqda. To‘lov shartlarini kiritavering.</p>}{routeError&&<div className="dispatch-attention"><span>{routeError} Qoralama saqlangan.</span><button type="button" className="text-button" onClick={()=>retryRoute(n=>n+1)}>Yo‘lni qayta hisoblash</button></div>}<p className="notice"><Phone size={16}/> {user?.name||"Hisobga kiring"} · {user?.phone||"Telefon tasdiqlanmagan"}</p><Field label="Narx, so‘m" icon={<Wallet size={15}/>} hint="Narxni kelishish uchun bo‘sh qoldiring.">{text('price',{type:'number',min:0,max:1000000000,step:1,placeholder:'1 800 000'})}</Field><div className="form-grid"><Field label="To‘lov shakli">{select('payment',payments)}</Field><Field label="To‘lov muddati">{text('payment_term',{required:true,maxLength:120})}</Field></div><HandlingFields value={handling} onChange={setHandling} kind={kind} part="payment"/><details className="listing-options"><summary><SlidersHorizontal size={16}/> Izoh va shoshilinchlik <ChevronDown size={16}/></summary><div><Field label="Izoh"><textarea value={draft.description} maxLength={1500} rows={3} onChange={e=>update('description',e.target.value)} placeholder="Yuk xususiyatlari, manzil va aloqa uchun qulay vaqt"/></Field><label className="check"><input type="checkbox" checked={draft.urgent} onChange={e=>update('urgent',e.target.checked)}/> Shoshilinch e’lon</label></div></details><p className="fine">E’lon jo‘nash vaqtidan 48 soat keyin qidiruvdan olinadi. Telefon profilingizdan olinadi. Narx platformada yechilmaydi — to‘lovni tomonlar kelishadi.</p></>}
 </div>
 <ErrorText error={error}/><div className="form-actions">{step>0&&<button type="button" className="secondary" onClick={()=>{setError('');setStep(step-1);}}><ChevronLeft size={17}/> Ortga</button>}<button className="primary" disabled={busy||(step===2&&demo)}>{busy?'Joylanmoqda…':step===0?'Yuk yoki transport':step===1?'To‘lov va tekshirish':'E’lonni joylash'}{step<2?<ChevronRight size={17}/>:<Send size={16}/>}</button></div></fieldset></form>;
}
function PackageCalculator({onApply}:{onApply:(weight:number,volume:number,length:number)=>void}){
 const [count,setCount]=useState('1'),[kg,setKg]=useState(''),[width,setWidth]=useState(''),[height,setHeight]=useState(''),[length,setLength]=useState('');
 const n=Number(count),w=Number(kg)*n/1000,v=Number(width)*Number(height)*Number(length)*n/1_000_000,l=Number(length)/100;
 const valid=Number.isInteger(n)&&n>0&&[w,v,l].every(x=>Number.isFinite(x)&&x>0)&&w<=100&&v<=300&&l<=30;
 return <details className="dispatch-disclosure"><summary>Qadoqlar bo‘yicha vazn va hajmni hisoblash</summary><div className="form-grid">{[['Soni',count,setCount],['Bir qadoq vazni, kg',kg,setKg],['Eni, sm',width,setWidth],['Balandligi, sm',height,setHeight],['Uzunligi, sm',length,setLength]].map(([label,current,set])=><label className="field" key={String(label)}><span>{String(label)}</span><input type="number" min="0.01" step="any" value={String(current)} onChange={e=>(set as (value:string)=>void)(e.target.value)}/></label>)}</div><p className="fine">Bir xil qadoqlar uchun hisob. Kuzovda egallanadigan uzunlikni joylashuvga qarab tekshiring.</p><button type="button" className="secondary" disabled={!valid} onClick={()=>onApply(w,v,l)}>Hisobni qo‘llash: {valid?`${w.toFixed(3)} t / ${v.toFixed(3)} m³`:'o‘lchamlarni kiriting'}</button></details>;
}
export function OfferForm({selected,mine,onDone,onCreate}:{selected:Listing;mine:Listing[];user?:User|null;onCreate?:()=>void;onDone:()=>void}){
 const choices=mine.filter(i=>i.kind!==selected.kind&&i.status==='active'&&new Date(i.expires_at)>new Date());
 const [choice,setChoice]=useState(choices[0]?.id||''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const id=useRef(crypto.randomUUID()),sending=useRef(false);
 const own=choices.find(item=>item.id===choice);
 const cargo=selected.kind==='cargo'?selected:own,truck=selected.kind==='truck'?selected:own;
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(sending.current||!cargo||!truck)return;
  const form=new FormData(e.currentTarget);
  sending.current=true;setBusy(true);setError('');
  try{await api('bookings','POST',{id:id.current,cargo_id:cargo.id,truck_id:truck.id,terms:readQuote(form)});onDone();}
  catch(e){setError((e as Error).message);}finally{sending.current=false;setBusy(false);}
 }
 return <form className="form-stack" onSubmit={submit}>
  <div className="route-summary"><Truck/><span>{selected.origin} → {selected.destination}<small>{selected.title}</small></span></div>
  {choices.length?<Field label={selected.kind==='cargo'?'Transportingizni tanlang':'Yukingizni tanlang'}>
   <select value={choice} onChange={e=>{id.current=crypto.randomUUID();setChoice(e.target.value);}} required>
    {choices.map(i=><option key={i.id} value={i.id}>{i.title} · {i.origin} → {i.destination} · {i.weight} t</option>)}
   </select>
  </Field>:<p className="notice">Avval mos {selected.kind==='cargo'?'transport':'yuk'} e’lonini yarating.</p>}
  {cargo&&truck&&<><QuoteFields key={choice} listing={cargo}/><DetourEstimate cargo={cargo} truck={truck}/>
   <p className="fine">Taklif 12 soat amal qiladi. Ikkinchi tomon qabul qilgach yuk band qilinadi.</p></>}
  <ErrorText error={error}/>
  {!choices.length&&onCreate&&<button type="button" className="secondary" onClick={onCreate}>Mos e’lon yaratish</button>}
  <button className="primary full" disabled={!own||busy}><Send size={16}/>{busy?'Yuborilmoqda…':'Narxli taklif yuborish'}</button>
 </form>;
}
