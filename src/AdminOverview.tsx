import { useEffect, useRef, useState } from 'react';
import { Activity, ArrowUpRight, FileWarning, Package, RefreshCw, ShieldCheck, Truck, Users } from 'lucide-react';
import { adminApi } from './client';

type Destination='users'|'listings'|'bookings'|'reports'|'audit'|'settings';
type OverviewData={stats:Record<string,number|string>;recentUsers:{id:string;name:string;verified:boolean;suspended:boolean}[];audit:{id:string;admin_name:string;action:string;created_at:string}[]};
const number=(value:number|string|undefined)=>new Intl.NumberFormat('uz-UZ').format(Number(value||0));
const actions:Record<string,string>={login:'Tizimga kirdi',create:'Yangi yozuv yaratdi',verify:'Tasdiqni yangiladi',suspend:'Kirish huquqini yangiladi',close:'E’lonni yopdi',cancel:'Kelishuvni bekor qildi',resolve:'Shikoyatni ko‘rib chiqdi',password:'Parolni yangiladi'};

export default function AdminOverview({onNavigate}:{onNavigate:(tab:Destination)=>void}){
 const [data,setData]=useState<OverviewData|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState(''),[updated,setUpdated]=useState<Date|null>(null);
 const request=useRef(0);
 async function load(){const id=++request.current;setBusy(true);setError('');try{const result=await adminApi<OverviewData>('admin-overview');if(id===request.current){setData(result);setUpdated(new Date());}}catch(e){if(id===request.current)setError((e as Error).message);}finally{if(id===request.current)setBusy(false);}}
 useEffect(()=>{void load();return()=>{request.current++;};},[]);
 if(error&&!data)return <div className="admin-error" role="alert"><FileWarning/><h2>Ma’lumotlarni yuklab bo‘lmadi</h2><p>{error}</p><button className="primary" disabled={busy} onClick={()=>void load()}>{busy?'Yuklanmoqda':'Qayta urinish'}</button></div>;
 const cards=[{key:'users',title:'Foydalanuvchilar',note:'Ro‘yxatdan o‘tgan hisoblar',icon:Users,to:'users'},{key:'active_listings',title:'Faol e’lonlar',note:'Muddati tugamagan e’lonlar',icon:Package,to:'listings'},{key:'active_bookings',title:'Faol reyslar',note:'Tasdiqlangan va yo‘ldagi yuklar',icon:Truck,to:'bookings'},{key:'open_reports',title:'Ochiq shikoyatlar',note:'Ko‘rib chiqilishi kutilmoqda',icon:FileWarning,to:'reports'}] as const;
 const shares=data?[{title:'Faol foydalanuvchilar',part:Number(data.stats.active_users),total:Number(data.stats.users)},{title:'Faol e’lonlar',part:Number(data.stats.active_listings),total:Number(data.stats.listings)},{title:'Faol reyslar',part:Number(data.stats.active_bookings),total:Number(data.stats.bookings)}]:[];
 return <>
  <section className="admin-hero"><div><span className="admin-eyebrow">E-LOGISTIKA / BOSHQARUV</span><h2>Har bir reys — nazoratda.</h2><p>E’lonlar, tashuvchilar va murojaatlarni bir joydan boshqaring.</p><div className="admin-hero-meta"><ShieldCheck size={16}/><span>{updated?`Yangilandi: ${updated.toLocaleTimeString('uz-UZ',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Tashkent'})} · Toshkent vaqti`:'Ma’lumotlar olinmoqda'}</span></div></div><button className="secondary" disabled={busy} onClick={()=>void load()}><RefreshCw className={busy?'is-spinning':''} size={17}/> {busy?'Yuklanmoqda':'Yangilash'}</button><div className="admin-orbit" aria-hidden="true"><Truck/><i/><i/></div></section>
  {error&&<div className="form-error" role="alert">{error} <button className="text-button" disabled={busy} onClick={()=>void load()}>Qayta urinish</button></div>}
  <section className="admin-cards" aria-label="Asosiy ko‘rsatkichlar" aria-busy={busy}>{cards.map(({key,title,note,icon:Icon,to})=><button className={`admin-card metric-${to}`} key={key} onClick={()=>onNavigate(to)}><span><Icon/></span><div><small>{title}</small>{data?<strong>{number(data.stats[key])}</strong>:<span className="skeleton metric-placeholder"/>}<small>{note}</small></div><ArrowUpRight className="metric-arrow"/></button>)}</section>
  <DispatchMetrics/>
  <div className="admin-grid"><section className="admin-panel"><header><h3>Tezkor vazifalar</h3><p>Kerakli bo‘limga bir bosishda o‘ting</p></header><div className="admin-shortcuts"><button onClick={()=>onNavigate('reports')}><FileWarning/><span><strong>Murojaatlarni ko‘rib chiqish</strong><small>{data?`${number(data.stats.open_reports)} ta ochiq shikoyat`:'Shikoyatlar bo‘limi'}</small></span><ArrowUpRight/></button><button onClick={()=>onNavigate('users')}><Users/><span><strong>Foydalanuvchilarni boshqarish</strong><small>Tasdiqlash, aloqa va kirish huquqlari</small></span><ArrowUpRight/></button><button onClick={()=>onNavigate('settings')}><ShieldCheck/><span><strong>Xavfsizlik va integratsiyalar</strong><small>Parol, administratorlar va Telegram bot</small></span><ArrowUpRight/></button></div></section>
  <section className="admin-panel"><header><h3>Platformadagi faollik</h3><p>Jami yozuvlar ichidagi faol yozuvlar ulushi</p></header><div className="admin-ratios">{!data?<div className="skeleton ratio-placeholder"/>:shares.map(({title,part,total})=>{const percent=total?Math.min(100,Math.round(part/total*100)):0;return <div key={title}><div><span>{title}</span><strong>{number(part)} / {number(total)}</strong></div><div className="admin-ratio-track" role="meter" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><span style={{width:`${percent}%`}}/></div></div>;})}</div></section></div>
  <div className="admin-grid"><section className="admin-panel"><header className="admin-panel-heading"><h3>Yangi foydalanuvchilar</h3><button className="text-button" onClick={()=>onNavigate('users')}>Barchasi <ArrowUpRight size={14}/></button></header><div className="admin-compact-list">{!data?<LoadingRows/>:!data.recentUsers.length?<p className="admin-empty">Hali foydalanuvchilar ro‘yxatdan o‘tmagan.</p>:data.recentUsers.map(u=><div key={u.id}><span className="admin-avatar">{u.name.charAt(0)}</span><div><strong>{u.name}</strong><small>{u.suspended?'Kirish cheklangan':u.verified?'Tekshirilgan hisob':'Tasdiqlanmagan hisob'}</small></div><span className={`admin-badge ${u.suspended?'danger':u.verified?'success':'neutral'}`}>{u.suspended?'Bloklangan':u.verified?'Tasdiqlangan':'Yangi'}</span></div>)}</div></section>
  <section className="admin-panel"><header className="admin-panel-heading"><h3>So‘nggi harakatlar</h3><button className="text-button" onClick={()=>onNavigate('audit')}>Jurnal <ArrowUpRight size={14}/></button></header><div className="admin-compact-list admin-timeline">{!data?<LoadingRows/>:!data.audit.length?<p className="admin-empty">Hozircha harakatlar qayd etilmagan.</p>:data.audit.slice(0,8).map(a=><div key={a.id}><span className="admin-avatar audit"><Activity/></span><div><strong>{a.admin_name}</strong><small>{actions[a.action]||a.action}</small></div><time dateTime={a.created_at}>{new Date(a.created_at).toLocaleString('uz-UZ',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Tashkent'})}</time></div>)}</div></section></div>
 </>;
}
function LoadingRows(){return <div className="admin-skeleton-table" role="status" aria-label="Ma’lumotlar yuklanmoqda">{[0,1,2].map(i=><div key={i} className="skeleton"/>)}</div>}

function DispatchMetrics(){
 type Metrics={metrics:{posted:string|number;with_offer:string|number;moved:string|number;first_offer_minutes:string|number|null};reasons:{reason:string;count:string|number}[]};
 const [data,setData]=useState<Metrics|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function load(){
  if(busy)return;
  setBusy(true);setError('');
  try{setData(await adminApi<Metrics>('admin-dispatch-metrics'));}
  catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 const m=data?.metrics,posted=Number(m?.posted||0),reasons=data?.reasons||[];
 return <section className="admin-panel dispatch-metrics"><header className="admin-panel-heading"><div><h3>E’lonlardan haqiqiy reysgacha</h3><p>Oxirgi 30 kun</p></div>
  <button className="secondary small" type="button" disabled={busy} onClick={()=>void load()}><Activity size={16}/> {busy?'Hisoblanmoqda…':data?'Yangilash':'Hisoblash'}</button>
 </header>
 {error&&<p className="form-error" role="alert">{error}</p>}
 {m&&<><div className="dispatch-kpi"><div><small>Birinchi narxli taklifgacha median vaqt</small><strong>{m.first_offer_minutes===null?'Taklif yo‘q':number(m.first_offer_minutes)+' daqiqa'}</strong></div>
  <div><small>Taklif olgan e’lonlar</small><strong>{number(m.with_offer)} / {number(m.posted)}</strong></div>
  <div><small>Ortishga yetgan yoki yetkazilgan</small><strong>{posted?Math.round(Number(m.moved)/posted*100):0}%</strong></div></div>
  <div className="dispatch-cancellations"><strong>Bekor qilish sabablari</strong>{reasons.length
   ?reasons.map(x=><p key={x.reason}>{x.reason}<b>{number(x.count)}</b></p>)
   :<p>Bu davrda bekor qilingan reys yo‘q.</p>}</div>
 </>}
 </section>;
}
