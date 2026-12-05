import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Truck, Package, Plus, Navigation, Radio, CheckCircle2, Star, LogOut, ShieldCheck, RefreshCw, ExternalLink, Copy, Route } from 'lucide-react';
import { api, ApiError, queueItems, discardQueue } from './client';
import { bodies, states, money, prettyDate, type User, type Listing, type Booking } from './domain';
import { ProfileForm, SetPasswordForm, Field, ErrorText } from './Forms';
import { Questions, AssetBook } from './WorkspaceTools';
import { DispatchCard, EditListing, PreferencesPanel } from './TripTools';
type Props={onEdit:(item:Listing)=>void;user:User;mine:Listing[];onReload:()=>void;onCreate:()=>void;onSelect:(i:Listing)=>void;onMessage:(s:string)=>void;onUser:(u:User)=>void;onLogout:()=>void;tab:string;focusBooking?:string;onDuplicate:(item:Listing,reverse:boolean)=>void};
function OfferComparison({bookings}:{bookings:Booking[]}){
 const groups=new Map<string,Booking[]>();
 for(const b of bookings.filter(b=>b.status==='pending'))groups.set(b.cargo_id,[...(groups.get(b.cargo_id)||[]),b]);
 const comparable=[...groups.values()].filter(rows=>rows.length>1);
 if(!comparable.length)return null;
 return <details className="dispatch-disclosure"><summary>Bir yuk bo‘yicha takliflarni solishtirish</summary>{comparable.map(rows=><section key={rows[0].cargo_id}><h4>{rows[0].cargo_title}</h4>{rows.map(b=><article className="workflow-card" key={b.id}><strong>{b.truck_title}</strong><p>{money(b.quote?.price??b.price)} so‘m · {b.quote?.payment_term||'Kelishuv bo‘yicha'}</p>{b.quote&&<small>Ortish: {prettyDate(b.quote.pickup_from)} — {prettyDate(b.quote.pickup_until)}</small>}<p className="fine">Taklifni qabul qilish uchun quyidagi reys kartochkasini oching.</p></article>)}</section>)}</details>;
}
export default function Dashboard(p:Props){
 const cacheKey='elogistika-bookings:'+p.user.id;
 const [bookings,setBookings]=useState<Booking[]>(()=>{
  try{
   const entry=JSON.parse(sessionStorage.getItem(cacheKey)||'null') as {items:Booking[];at:number}|null;
   return entry&&Date.now()-entry.at<24*3600000?entry.items:[];
  }catch{return [];}
 });
 const [loading,setLoading]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(''),[section,setSection]=useState('bookings');
 const [stale,setStale]=useState(!navigator.onLine);
 const request=useRef<AbortController|null>(null);
 const [queue,setQueue]=useState<Awaited<ReturnType<typeof queueItems>>>([]);
 const load=useCallback(async()=>{
  if(request.current||!navigator.onLine){if(!navigator.onLine)setStale(true);return;}
  const control=new AbortController();request.current=control;setLoading(true);
  try{
   const r=await api<{items:Booking[]}>('bookings','GET',undefined,{},control.signal);
   if(control.signal.aborted)return;
   setBookings(r.items);setError('');setStale(false);
   try{sessionStorage.setItem(cacheKey,JSON.stringify({items:r.items,at:Date.now()}));}catch{}
  }catch(e){if(!control.signal.aborted){setStale(true);if(e instanceof ApiError)setError(e.message);}}
  finally{if(request.current===control){request.current=null;setLoading(false);}}
 },[cacheKey]);
 useEffect(()=>{
  if(p.tab==='profile')return;
  const refresh=()=>{if(document.visibilityState==='visible')void load();};
  refresh();const timer=setInterval(refresh,45000);
  window.addEventListener('online',refresh);window.addEventListener('dispatch-synced',refresh);
  return()=>{clearInterval(timer);request.current?.abort();request.current=null;window.removeEventListener('online',refresh);window.removeEventListener('dispatch-synced',refresh);};
 },[load,p.tab]);
 useEffect(()=>{if(p.focusBooking)setSection('bookings');},[p.focusBooking]);
 useEffect(()=>{let alive=true;const update=()=>void queueItems(p.user.id).then(q=>{if(alive)setQueue(q);});update();window.addEventListener('queuechange',update);return()=>{alive=false;window.removeEventListener('queuechange',update);};},[p.user.id]);
 async function close(i:Listing){setBusy(i.id);try{await api('close','POST',{id:i.id});p.onReload();p.onMessage('E’lon yopildi.');}catch(e){setError((e as Error).message);}finally{setBusy('');}}
 async function track(id:string|null){setBusy(id||'stop');try{await api('tracking','POST',{id});p.onUser({...p.user,tracking_trip:id});p.onMessage(id?'GPS ulash yoqildi. Ilova ochiq bo‘lganda joylashuv yuboriladi.':'Joylashuv ulash to‘xtatildi.');}catch(e){setError((e as Error).message);}finally{setBusy('');}}
 const counts={active:p.mine.filter(i=>i.status==='active'&&new Date(i.expires_at)>new Date()).length,progress:bookings.filter(b=>['accepted','loaded'].includes(b.status)).length,done:bookings.filter(b=>b.status==='delivered').length};
 const activeId=p.focusBooking||bookings.find(b=>['accepted','loaded'].includes(b.status))?.id;
 async function saveVehicle(item:Listing){
  if(busy)return;
  setBusy(item.id);setError('');
  try{
   const {title,weight,volume,length,body,vehicle,loading,plate}=item;
   await api('preferences','PATCH',{vehicle:{title:title.slice(0,100),weight,volume,length,body,vehicle,loading,plate}});
   p.onMessage('Mashina saqlandi. Keyingi e’londa ma’lumotlarini bir bosishda qo‘llang.');
  }catch(e){setError((e as Error).message);}finally{setBusy('');}
 }
 return <section className="dashboard"><div className="page-heading"><div><span className="eyebrow">SHAXSIY KABINET</span><h1>{p.tab==='profile'?'Profil va sozlamalar':'Reyslarim'}</h1><p>{p.tab==='profile'?'Aloqa ma’lumotlaringiz va hisob xavfsizligi.':'Barcha yo‘nalishlar va kelishuvlar bir joyda.'}</p></div><button className="primary" onClick={p.onCreate}><Plus size={18}/> E’lon berish</button></div>
 {p.tab==='profile'?<div className="profile-grid"><section className="surface"><ProfileForm user={p.user} onSaved={p.onUser}/></section><section className="surface"><h3>Hisobingiz</h3><p className="muted">{p.user.phone_verified?p.user.phone:'Telefon tasdiqlanmagan'}</p>{p.user.telegram_id&&<p>Telegram: {p.user.telegram_username?`@${p.user.telegram_username}`:`ID ${p.user.telegram_id}`}</p>}<p className="fine">Telefon faqat Telegram kontakti bilan tasdiqlanadi. “Tasdiqlangan” belgisi esa hujjatlar tekshirilgandan keyin administrator tomonidan alohida beriladi.</p>{p.user.has_password?<PasswordForm onDone={p.onLogout}/>:<details className="disclosure"><summary>Brauzerdan kirish uchun parol yaratish</summary><SetPasswordForm onSaved={p.onUser}/></details>}<button className="secondary full" onClick={p.onLogout}><LogOut size={17}/> Hisobdan chiqish</button></section><PreferencesPanel user={p.user} onMessage={p.onMessage}/><AssetBook user={p.user} mine={p.mine} onUse={p.onDuplicate}/></div>:<>
 <div className="stats-strip"><div><Package size={22}/><span><strong>{counts.active}</strong>Faol e’lon</span></div><div><Truck size={22}/><span><strong>{counts.progress}</strong>Jarayondagi reys</span></div><div><CheckCircle2 size={22}/><span><strong>{counts.done}</strong>Yetkazilgan</span></div></div>
 <details className="dispatch-disclosure"><summary>Savollar va javoblar</summary><Questions user={p.user}/></details><OfferComparison bookings={bookings}/><div className="section-toolbar"><div className="plain-tabs"><button className={section==='bookings'?'active':''} onClick={()=>setSection('bookings')}>Buyurtmalar <span>{bookings.length}</span></button><button className={section==='listings'?'active':''} onClick={()=>setSection('listings')}>E’lonlarim <span>{p.mine.length}</span></button><button className={section==='queue'?'active':''} onClick={()=>setSection('queue')}>Oflayn navbat <span>{queue.length}</span></button></div><button className="icon-button" aria-label="Ma’lumotlarni yangilash" onClick={()=>{void load();p.onReload();}}><RefreshCw size={18}/></button></div>
 <ErrorText error={error}/>{loading&&<p className="muted">Ma’lumotlar yuklanmoqda…</p>}
 {section==='bookings'&&<div className="booking-list">
  {stale&&<p className="notice">Oxirgi saqlangan reyslar. Aloqa tiklangach ro‘yxat yangilanadi.</p>}
  {!loading&&!bookings.length&&<Empty icon={<Truck/>} title="Hali reys yo‘q" text="Mos e’lonni ochib, narx va vaqtni ko‘rsatgan holda taklif yuboring."/>}
  {p.focusBooking&&!loading&&bookings.length>0&&!bookings.some(b=>b.id===p.focusBooking)&&<p className="notice">Havoladagi reys ro‘yxatda topilmadi.</p>}
  {bookings.map(b=><DispatchCard key={b.id} booking={b} user={p.user} openInitially={activeId===b.id}
   onReload={()=>{void load();p.onReload();}} onMessage={p.onMessage} onTrack={track} trackingBusy={!!busy}
   review={b.status==='delivered'&&!b.reviewed?<ReviewForm booking={b} onDone={()=>{void load();p.onMessage('Baho yuborildi.');}}/>:b.reviewed?<span className="success"><Star size={15}/> Baholangan</span>:undefined}/>)}
 </div>}
 {section==='listings'&&<div className="booking-list">{!p.mine.length&&<Empty icon={<Package/>} title="Hali e’lon yo‘q" text="Yukingizni yoki transportingizni joylab, birinchi hamkoringizni toping."/>}{p.mine.map(i=><article className="booking-row" key={i.id}><div className="booking-main"><span className={`feature-icon ${i.kind==='cargo'?'orange':''}`}>{i.kind==='cargo'?<Package/>:<Truck/>}</span><div><span className="status">{new Date(i.expires_at)<new Date()&&i.status==='active'?'Muddati tugagan':states[i.status]}</span><h3>{i.title}</h3><p>{i.origin} → {i.destination} · {i.weight} t · {bodies[i.body]}</p></div><strong className="booking-price">{money(i.price)} <small>so‘m</small></strong></div><div className="booking-actions"><button className="secondary small" onClick={()=>p.onSelect(i)}>Xaritada ko‘rish</button><button type="button" className="secondary small" onClick={()=>p.onDuplicate(i,false)}><Copy size={15}/> Nusxalash</button>{i.kind==='truck'&&<><button type="button" className="secondary small" onClick={()=>p.onDuplicate(i,true)}><Route size={15}/> Qaytish reysi</button><button type="button" className="text-button" disabled={!!busy} onClick={()=>void saveVehicle(i)}>Mashinamni saqlash</button></>}{i.kind==='truck'&&i.status==='active'&&new Date(i.expires_at)>new Date()&&<button className={p.user.tracking_trip===i.id?'primary small':'secondary small'} disabled={!!busy} onClick={()=>void track(p.user.tracking_trip===i.id?null:i.id)}><Navigation size={15}/>{p.user.tracking_trip===i.id?'GPS ulashni to‘xtatish':'GPS ulash'}</button>}{i.status==='active'&&<button className="text-button danger" disabled={busy===i.id} onClick={()=>void close(i)}>E’lonni yopish</button>}</div>{i.status==='active'&&<button type="button" className="secondary small" onClick={()=>p.onEdit(i)}>Manzil va yukni to‘liq tahrirlash</button>}{i.status==='active'&&<EditListing key={i.id+':'+i.departure+':'+i.price} item={i} onSaved={()=>{p.onReload();p.onMessage('E’lon yangilandi.');}}/>}{p.user.tracking_trip===i.id&&<p className="tracking-note"><Radio size={15}/> Fon kuzatuvi uchun bot chatida Telegram “Jonli joylashuv” yuboring. <a href={import.meta.env.VITE_TELEGRAM_BOT_USERNAME?`https://t.me/${import.meta.env.VITE_TELEGRAM_BOT_USERNAME}`:'https://telegram.org'} target="_blank" rel="noreferrer">Botni ochish <ExternalLink size={13}/></a></p>}</article>)}</div>}
 {section==='queue'&&<div>{!queue.length&&<Empty icon={<CheckCircle2/>} title="Hammasi sinxronlangan" text="Aloqa uzilganda reys holati va GPS amallari shu yerda saqlanadi."/>}{queue.map(q=><article className="queue-row" key={q.id}><div><strong>{q.action==='gps'?'GPS joylashuvi':'Reys holatini o‘zgartirish'}</strong><p>{q.error||'Serverga yuborilishi kutilmoqda. Hali tasdiqlanmagan.'}</p><small>{prettyDate(new Date(q.created).toISOString())}</small></div><button className="text-button" onClick={()=>void discardQueue(q.id)}>Navbatdan o‘chirish</button></article>)}</div>}
 </>}
 </section>;
}
export function Empty({icon,title,text}:{icon:ReactNode;title:string;text:string}){return <div className="empty"><span>{icon}</span><h3>{title}</h3><p>{text}</p></div>;}
function ReviewForm({booking,onDone}:{booking:Booking;onDone:()=>void}){const [open,setOpen]=useState(false),[rating,setRating]=useState(5),[comment,setComment]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);if(!open)return <button className="secondary small" onClick={()=>setOpen(true)}><Star size={15}/> Hamkorni baholash</button>;return <form className="review-form" onSubmit={async e=>{e.preventDefault();setBusy(true);try{await api('reviews','POST',{booking_id:booking.id,rating,comment});onDone();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}><select aria-label="Baho" value={rating} onChange={e=>setRating(Number(e.target.value))}>{[5,4,3,2,1].map(n=><option key={n} value={n}>{n} yulduz</option>)}</select><input aria-label="Izoh" placeholder="Tajriba haqida qisqa izoh" maxLength={1000} value={comment} onChange={e=>setComment(e.target.value)}/><button className="primary small" disabled={busy}>Yuborish</button><ErrorText error={error}/></form>;}
function PasswordForm({onDone}:{onDone:()=>void}){const [error,setError]=useState(''),[busy,setBusy]=useState(false);return <details className="disclosure"><summary>Parolni o'zgartirish</summary><form className="form-stack" onSubmit={async e=>{e.preventDefault();const f=new FormData(e.currentTarget);setBusy(true);try{await api('password','PATCH',{current:f.get('current'),next:f.get('next')});onDone();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}><Field label="Joriy parol"><input name="current" type="password" required autoComplete="current-password"/></Field><Field label="Yangi parol" hint="Kamida 8 ta belgi, kamida bitta harf va bitta raqam."><input name="next" type="password" required minLength={8} maxLength={128} autoComplete="new-password"/></Field><ErrorText error={error}/><button className="primary full" disabled={busy}>Parolni yangilash va chiqish</button></form></details>;}
export function Admin({onMessage}:{onMessage:(s:string)=>void}){
 type AdminUser={id:string;name:string;role:string;verified:boolean;suspended:boolean};type Report={id:string;listing_id:string;reason:string;title:string};
 const [data,setData]=useState<{users:AdminUser[];reports:Report[]}>({users:[],reports:[]}),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const load=()=>api<typeof data>('admin').then(setData).catch(e=>setError(e.message));useEffect(()=>{void load();},[]);
 const change=async(type:string,id:string,value:boolean)=>{setBusy(true);try{await api('admin','PATCH',{type,id,value});await load();}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 return <section className="dashboard"><div className="page-heading"><div><span className="eyebrow">BOSHQARUV</span><h1>Administrator</h1><p>Foydalanuvchilar va shikoyatlarni boshqarish.</p></div><button className="primary" disabled={busy} onClick={async()=>{setBusy(true);try{await api('admin-bot','POST',{});onMessage('Telegram bot menyusi va webhook sozlandi.');}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>Telegram botni ulash</button></div><ErrorText error={error}/><section className="surface"><h3>Ochiq shikoyatlar ({data.reports.length})</h3>{!data.reports.length&&<p className="muted">Hozircha shikoyat yo‘q.</p>}{data.reports.map(r=><div className="admin-row" key={r.id}><div><strong>{r.title}</strong><p>{r.reason}</p></div><button className="secondary small" disabled={busy} onClick={()=>void change('resolve',r.id,true)}>Ko‘rib chiqildi</button><button className="text-button danger" disabled={busy} onClick={async()=>{try{await api('close','POST',{id:r.listing_id});onMessage('E’lon yopildi.');}catch(e){setError((e as Error).message);}}}>E’lonni yopish</button></div>)}</section><section className="surface"><h3>Foydalanuvchilar (oxirgi 100 ta)</h3>{data.users.map(u=><div className="admin-row" key={u.id}><div><strong>{u.name}</strong><small>{u.role} · {u.id}</small></div><button className="secondary small" disabled={busy} onClick={()=>void change('verify',u.id,!u.verified)}><ShieldCheck size={15}/>{u.verified?'Tasdiqni olib tashlash':'Tasdiqlash'}</button><button className="text-button danger" disabled={busy} onClick={()=>void change('suspend',u.id,!u.suspended)}>{u.suspended?'Blokdan chiqarish':'Bloklash'}</button></div>)}</section></section>;
}
