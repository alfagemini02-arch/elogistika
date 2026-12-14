import { LocateFixed } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Map as MapIcon, Truck, Package, Bookmark, UserRound, Plus, Search, SlidersHorizontal, ArrowUpDown, ChevronRight, X, Moon, Sun, ShieldCheck, Phone, Flag, Weight, Box, Ruler, CalendarDays, Banknote, Navigation, WifiOff, Info, Check, Menu, RefreshCw, Star, ArrowLeft } from 'lucide-react';
import { bodies, cities, payments, roles, vehicles, states, money, prettyDate, matchCargo, displayLocationLabel, type User, type Listing, type Preferences } from './domain';
import { api, ApiError, getToken, saveAuth, clearAuth, cacheListings, cachedListings, flushQueue, queueAction, telegram, startNativeTracking, stopNativeTracking, startBrowserTracking, stopBrowserTracking } from './client';
import { demoListings } from './demo';
import { Modal, AuthForm, ListingForm, OfferForm, Field, ErrorText, SetPasswordForm } from './Forms';
import { Questions, RelevantListings } from './WorkspaceTools';
import Dashboard, { Empty } from './Dashboard';
import RouteDetails from './RouteDetails';
import { initializeTelegramView } from './telegram';
import { listingPriceLabel } from './listingText';
const LogisticsMap=lazy(()=>import('./Map'));
const AdminPortal=lazy(()=>import('./AdminPortal'));
type FeedPage={items:Listing[];demo:boolean;nextCursor?:string|null};
type ModalName='auth'|'create'|'offer'|'report'|'about'|'set-password'|'relevant'|null;
const presentListing=(item:Listing):Listing=>({
 ...item,
 origin:displayLocationLabel(item.origin,item.pickup),
 destination:displayLocationLabel(item.destination,item.dropoff),
 stops:item.stops?.map(stop=>({...stop,label:displayLocationLabel(stop.label,stop.point)}))
});
const presentListings=(items:Listing[])=>items.map(presentListing);

export default function App(){return window.location.pathname.replace(/\/+$/,'')==='/admin'?<Suspense fallback={<p>Admin panel yuklanmoqda…</p>}><AdminPortal/></Suspense>:<PublicApp/>;}
function PublicApp(){
 const [items,setItems]=useState<Listing[]>([]),[mine,setMine]=useState<Listing[]>([]),[liveDrivers,setLiveDrivers]=useState<Listing[]>([]),[selected,setSelected]=useState<Listing|null>(null);
 const [detailOpen,setDetailOpen]=useState(false),[feedRevision,setFeedRevision]=useState(0);
 const freshFeed=useRef(false);
 const [user,setUser]=useState<User|null>(()=>{
  if(navigator.onLine||!getToken())return null;
  try{
   const entry=JSON.parse(sessionStorage.getItem('elogistika-offline-user')||'null') as {at:number;user:User}|null;
   return entry&&Date.now()-entry.at<24*3600000?entry.user:null;
  }catch{return null;}
 });
 const [focusBooking]=useState(()=>new URLSearchParams(window.location.search).get('booking')||'');
 const [focusListing]=useState(()=>new URLSearchParams(window.location.search).get('listing')||'');
 const tripOpened=useRef(false),[listingSeed,setListingSeed]=useState<{item:Listing;reverse:boolean;edit?:boolean}>();
 const [demo,setDemo]=useState(false),[testLoginEnabled,setTestLoginEnabled]=useState(false),[loading,setLoading]=useState(true),[authChecking,setAuthChecking]=useState(true),[error,setError]=useState(''),[toast,setToast]=useState(''),[offline,setOffline]=useState(!navigator.onLine),[stale,setStale]=useState(false);
 const [view,setView]=useState(user&&!navigator.onLine?'trips':'map'),[modal,setModal]=useState<ModalName>(null),[kind,setKind]=useState<'cargo'|'truck'>('cargo'),[from,setFrom]=useState(''),[to,setTo]=useState(''),[query,setQuery]=useState('');
 const [mapToolsOpen,setMapToolsOpen]=useState(false);
 const currentView=useRef(view);currentView.current=view;
 const [near,setNear]=useState<[number,number]|null>(null),[radius,setRadius]=useState('30');
 const chooseKind=(value:'cargo'|'truck')=>setKind(value);
 const [chip,setChip]=useState('all'),[filters,setFilters]=useState(false),[body,setBody]=useState(''),[payment,setPayment]=useState(''),[maxWeight,setMaxWeight]=useState(''),[verified,setVerified]=useState(false),[sort,setSort]=useState('new');
 const [dark,setDark]=useState(()=>localStorage.getItem('yolyuk-theme')==='dark'),[saved,setSaved]=useState<string[]>(()=>{try{return (JSON.parse(localStorage.getItem('yolyuk-saved')||'[]') as unknown[]).filter((id):id is string=>typeof id==='string'&&/^[0-9a-f-]{36}$/i.test(id)).slice(0,500);}catch{return [];}}),[snap,setSnap]=useState(1),[more,setMore]=useState(false);
 const [hasMore,setHasMore]=useState(false),[loadingMore,setLoadingMore]=useState(false),[matches,setMatches]=useState<{cargo:Listing;detour:number}[]>([]),[backhaul,setBackhaul]=useState<Listing[]>([]),[matchLoading,setMatchLoading]=useState(false);
 const drag=useRef(0),didDrag=useRef(false),feedVersion=useRef(0);
 const feedRequest=useRef<AbortController|null>(null),cursor=useRef<string|null>(null),expandedFeed=useRef(false);
 const [detailError,setDetailError]=useState(''),[detailAttempt,retryDetail]=useState(0);
 const [locationState,setLocationState]=useState<{id:string;position:Listing['position'];gps_at:string}|null>(null);
 const [locationAttempt,requestLocation]=useState(0);
 const closeModal=useCallback(()=>{setModal(null);setListingSeed(undefined);},[]);
 const notify=useCallback((s:string)=>setToast(s),[]);
 const feedParams={...(near?{near:JSON.stringify(near),radius}:{}),kind,from,to,query:query.trim(),body,payment,chip,sort,maxWeight,verified:String(verified),...(view==='saved'?{saved:JSON.stringify(saved)}:{})};
 const feedKey=JSON.stringify(feedParams);
 const showMap=['map','list','saved'].includes(view);
 useEffect(()=>{
  expandedFeed.current=false;cursor.current=null;feedVersion.current++;
  setItems([]);setHasMore(false);setLoading(true);setStale(false);setError('');
  return()=>{feedVersion.current++;feedRequest.current?.abort();feedRequest.current=null;};
 },[feedKey,showMap,feedRevision]);
 const refresh=useCallback(async(fresh=false)=>{
  if(feedRequest.current)return;
  const controller=new AbortController();feedRequest.current=controller;
  const version=++feedVersion.current;
  try{
   const r=await api<FeedPage>('listings','GET',undefined,{...JSON.parse(feedKey),...(fresh||freshFeed.current?{fresh:'1'}:{})},controller.signal);
   if(version!==feedVersion.current)return;
   cursor.current=r.nextCursor??null;expandedFeed.current=false;freshFeed.current=false;
    setItems(presentListings(r.items));setDemo(r.demo);setHasMore(!!cursor.current);setStale(false);setError('');
   void cacheListings(r.items,r.demo,feedKey);
  }catch(e){
   if(version!==feedVersion.current||controller.signal.aborted)return;
   const cache=await cachedListings(feedKey);if(version!==feedVersion.current)return;
    if(cache){setItems(presentListings(cache.items));setDemo(cache.demo);setStale(true);}
   setError((e as Error).message);
  }finally{
   if(feedRequest.current===controller)feedRequest.current=null;
   if(version===feedVersion.current)setLoading(false);
  }
 },[feedKey]);
 const loadMine=useCallback(async()=>{if(!user){setMine([]);return;}if(!navigator.onLine)return;try{const r=await api<{items:Listing[]}>('mine');setMine(presentListings(r.items));}catch(e){if(e instanceof ApiError&&e.status===401){setUser(null);void clearAuth();}else notify((e as Error).message);}},[user?.id,notify]);
 useEffect(()=>{
  if(!showMap)return;
  const initial=setTimeout(()=>void refresh(),300);
  const id=setInterval(()=>{if(!expandedFeed.current&&document.visibilityState==='visible'&&navigator.onLine)void refresh();},30000);
  return()=>{clearTimeout(initial);clearInterval(id);};
 },[refresh,showMap,feedRevision]);
 useEffect(()=>{void loadMine();},[loadMine]);
 useEffect(()=>{
  let alive=true;let activeTelegram=telegram();let restoreTelegram=()=>{};
  const prepareTelegram=()=>{restoreTelegram();restoreTelegram=initializeTelegramView(activeTelegram);};
  const waitForTelegram=async()=>{for(let attempt=0;attempt<20;attempt++){const current=telegram();if(current?.initData)return current;await new Promise(resolve=>setTimeout(resolve,100));}return telegram();};
  const applyUser=(next:User)=>{if(!alive)return;setUser(next);if(!next.onboarding_complete)setView('profile');if(!next.onboarding_complete)notify("Telegram profilingiz aniqlandi. Telefon, ism va rolingizni tasdiqlab ro'yxatdan o'tishni yakunlang.");else if(!next.has_password&&!activeTelegram?.initData)setModal('set-password');};
  const init=async()=>{try{
   const cfg=await api<{demo:boolean;telegram:boolean;testLoginEnabled?:boolean}>('config');
   if(alive){setDemo(cfg.demo);setTestLoginEnabled(!!cfg.testLoginEnabled);}
   let authenticated=false;
   if(activeTelegram&&!activeTelegram.initData&&cfg.telegram)activeTelegram=await waitForTelegram();
   if(!alive)return;prepareTelegram();
   if(activeTelegram?.initData&&cfg.telegram){const r=await api<{user:User;token:string}>('auth','POST',{mode:'telegram',initData:activeTelegram.initData});saveAuth(r.token);applyUser(r.user);authenticated=true;}
   if(!authenticated&&getToken()){try{const r=await api<{user:User}>('me');applyUser(r.user);authenticated=true;}catch(e){if(e instanceof ApiError&&e.status===401)await clearAuth();else throw e;}}
  }catch(e){if(e instanceof ApiError&&e.status===401)await clearAuth();else if(alive&&navigator.onLine)notify((e as Error).message);}finally{if(alive)setAuthChecking(false);}};void init();
  return()=>{alive=false;restoreTelegram();};
 },[notify]);
 useEffect(()=>{document.documentElement.dataset.theme=dark?'dark':'light';localStorage.setItem('yolyuk-theme',dark?'dark':'light');},[dark]);
 useEffect(()=>{localStorage.setItem('yolyuk-saved',JSON.stringify(saved));},[saved]);
 useEffect(()=>{if(!toast)return;const id=setTimeout(()=>setToast(''),6000);return()=>clearTimeout(id);},[toast]);
 useEffect(()=>{const online=()=>{setOffline(false);void refresh();if(user)void flushQueue(user);};const off=()=>setOffline(true);window.addEventListener('online',online);window.addEventListener('offline',off);const id=setInterval(()=>{if(user)void flushQueue(user).catch(()=>{});},15000);if(user)void flushQueue(user).catch(()=>{});return()=>{window.removeEventListener('online',online);window.removeEventListener('offline',off);clearInterval(id);};},[user,refresh]);
 useEffect(()=>{
  if(!user?.tracking_trip||!navigator.geolocation)return;let alive=true;const tripId=user.tracking_trip;
  const tick=()=>{if(document.visibilityState!=='visible')return;navigator.geolocation.getCurrentPosition(async p=>{if(!alive)return;const b={id:tripId,point:[p.coords.longitude,p.coords.latitude],recorded_at:new Date(p.timestamp).toISOString()};try{if(!navigator.onLine){await queueAction(user.id,'gps',b);return;}await api('gps','POST',b);}catch(e){if(!(e instanceof ApiError))await queueAction(user.id,'gps',b).catch(()=>{});}},()=>{if(alive)notify('GPS olinmadi. Brauzerda joylashuv ruxsatini tekshiring.');},{enableHighAccuracy:true,timeout:15000,maximumAge:30000});};tick();const id=setInterval(tick,60000);return()=>{alive=false;clearInterval(id);};
 },[user?.id,user?.tracking_trip,notify]);
 useEffect(()=>{
  if(view!=='map'||!user||demo){setLiveDrivers([]);return;}
  let alive=true;const load=()=>api<{items:Listing[]}>('driver-map').then(r=>{if(alive)setLiveDrivers(presentListings(r.items));}).catch(()=>{});
  void load();const timer=setInterval(load,30000);return()=>{alive=false;clearInterval(timer);};
 },[view,user?.id,demo]);
 useEffect(()=>{
  setMatchLoading(false);if(!selected||selected.kind!=='truck'){setMatches([]);setBackhaul([]);return;}let alive=true;setMatches([]);setBackhaul([]);
  if(demo){setMatches(demoListings.map(c=>matchCargo(selected,c)).filter((m):m is NonNullable<typeof m>=>!!m));return;}
   if(!user)return;setMatchLoading(true);api<{items:{cargo:Listing;detour:number}[];backhaul:Listing[]}>('matches','GET',undefined,{id:selected.id}).then(r=>{if(alive){setMatches(r.items.map(entry=>({...entry,cargo:presentListing(entry.cargo)})));setBackhaul(presentListings(r.backhaul));}}).catch(e=>{if(alive)notify(e.message);}).finally(()=>{if(alive)setMatchLoading(false);});return()=>{alive=false;};
 },[selected?.id,user?.id,demo,notify]);
 useEffect(()=>{
  setDetailError('');
  if(!selected||demo||selected.route.length)return;
  const id=selected.id,controller=new AbortController();
  void api<{item:Listing}>('listing','GET',undefined,{id},controller.signal)
   .then(({item})=>{if(!controller.signal.aborted)setSelected(current=>current?.id===id?item:current);})
   .catch(e=>{if(!controller.signal.aborted)setDetailError((e as Error).message);});
  return()=>controller.abort();
 },[selected?.id,detailAttempt,demo]);
 useEffect(()=>{
  if(!user||!selected||selected.kind!=='truck'||demo||!locationAttempt)return;
  const id=selected.id,controller=new AbortController();
  void api<{location:{position:Listing['position'];gps_at:string}|null}>('trip-position','GET',undefined,{id},controller.signal)
   .then(({location})=>{
    if(controller.signal.aborted)return;
    setLocationState(location?{id,...location}:null);
    if(!location)notify('Bu reysning jonli joylashuvi hozir mavjud emas.');
   }).catch(e=>{if(!controller.signal.aborted)notify((e as Error).message);});
  return()=>controller.abort();
 },[selected?.id,user?.id,demo,locationAttempt,notify]);
 const select=useCallback((item:Listing)=>{setLocationState(null);requestLocation(0);setDetailOpen(currentView.current!=='map');setView(v=>['list','saved','map'].includes(v)?v:'map');setSelected(item);setSnap(1);telegram()?.HapticFeedback?.selectionChanged();},[]);
 useEffect(()=>{
  if(!user)return;
  try{sessionStorage.setItem('elogistika-offline-user',JSON.stringify({at:Date.now(),user}));}catch{}
  if(focusBooking&&user.onboarding_complete&&!tripOpened.current){tripOpened.current=true;setView('trips');}
 },[user,focusBooking]);
 useEffect(()=>{
  if(!/^[0-9a-f-]{36}$/i.test(focusListing))return;
  const control=new AbortController();
  void api<{item:Listing}>('listing','GET',undefined,{id:focusListing},control.signal)
   .then(({item})=>{if(!control.signal.aborted)select(item);})
   .catch(e=>{if(!control.signal.aborted)notify((e as Error).message);});
  return()=>control.abort();
 },[focusListing,select,notify]);
 const toggleSave=(id:string)=>setSaved(s=>s.includes(id)?s.filter(v=>v!==id):[...s.slice(-499),id]);
 const requireUser=(fn:()=>void)=>{if(!user){if(authChecking){notify('Telegram orqali avtomatik kirish tekshirilmoqda.');return;}setModal('auth');return;}if(!user.onboarding_complete){setView('profile');notify('Avval telefon va profilingizni tasdiqlang.');return;}fn();};
 const navigate=(v:string)=>{setMore(false);setMapToolsOpen(false);if(['trips','profile'].includes(v)&&!user){if(authChecking){notify('Telegram orqali avtomatik kirish tekshirilmoqda.');return;}setModal('auth');return;}if(user&&!user.onboarding_complete&&v!=='profile'){setView('profile');notify("Avval ro'yxatdan o'tishni yakunlang.");return;}setView(v);setSelected(null);};
 const reloadAll=()=>{
  if(showMap){feedVersion.current++;feedRequest.current?.abort();feedRequest.current=null;void refresh(true);}
  void loadMine();
 };
 const onAuth=(u:User)=>{setUser(u);closeModal();if(!u.onboarding_complete){setView('profile');notify("Telefon, ism va rolingizni tasdiqlab ro'yxatdan o'tishni yakunlang.");}else if(!u.has_password)setModal('set-password');else notify('Hisobingizga kirdingiz.');};
 const updateUser=(u:User)=>{setUser(u);if(u.onboarding_complete&&!u.has_password)setModal('set-password');};
 const logout=async()=>{try{await api('logout','POST',{});}catch{}await clearAuth();setUser(null);setMine([]);setView('map');setSelected(null);notify('Hisobdan chiqdingiz.');};
 const visible=useMemo(()=>{
  if(!demo)return items;
  let result=items.filter(i=>i.kind===kind&&(!from||i.origin.toLocaleLowerCase().includes(from.toLocaleLowerCase()))&&(!to||i.destination.toLocaleLowerCase().includes(to.toLocaleLowerCase())));
  if(view==='saved')result=result.filter(i=>saved.includes(i.id));
  if(query)result=result.filter(i=>`${i.title} ${i.origin} ${i.destination}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  result=result.filter(i=>(chip!=='dogruz'||i.dogruz)&&(chip!=='cash'||i.payment==='cash')&&(chip!=='urgent'||i.urgent)&&(!body||i.body===body)&&(!payment||i.payment===payment)&&(!maxWeight||(i.kind==='truck'?i.free_weight>=Number(maxWeight):i.weight<=Number(maxWeight)))&&(!verified||i.verified));
  return result.sort((a,b)=>sort==='price'?a.price-b.price:sort==='weight'?b.weight-a.weight:new Date(b.created_at).getTime()-new Date(a.created_at).getTime());
 },[demo,items,kind,from,to,view,saved,query,chip,body,payment,maxWeight,verified,sort]);
 const filterCount=[body,payment,maxWeight,verified].filter(Boolean).length;
 const resetFilters=()=>{setNear(null);setFrom('');setTo('');setQuery('');setChip('all');setBody('');setPayment('');setMaxWeight('');setVerified(false);};
 const onListingCreated=(item:Listing)=>{
  // Ignore requests for the previous (often opposite-kind) feed and bypass CDN cache.
  feedVersion.current++;feedRequest.current?.abort();feedRequest.current=null;freshFeed.current=true;
  resetFilters();setSort('new');chooseKind(item.kind);setFilters(false);setFeedRevision(value=>value+1);
  const presented=presentListing(item);
  setMine(current=>[presented,...current.filter(entry=>entry.id!==item.id)]);
  closeModal();select(presented);notify("E'loningiz joylandi va xaritada ochildi.");
 };
 async function showRelevant(){
  if(!user){navigate('profile');return;}
  if(mine.some(i=>i.status==='active'&&Date.parse(i.expires_at)>Date.now())){setModal('relevant');return;}
  const active=mine.filter(i=>i.status==='active'&&Date.parse(i.expires_at)>Date.now());
  if(user.role==='shipper'){
   const cargo=active.find(i=>i.kind==='cargo');
   if(!cargo){setKind('truck');setFilters(true);notify('Yukingizga mos transport uchun minimal bo‘sh sig‘imni kiriting.');return;}
   resetFilters();setKind('truck');setBody(cargo.body);setMaxWeight(String(cargo.weight));
   setFrom(cities[cargo.origin]?cargo.origin:'');setTo(cities[cargo.destination]?cargo.destination:'');
   setView('list');setSelected(null);setFilters(true);return;
  }
  const truck=active.find(i=>i.id===user.tracking_trip&&i.kind==='truck')||active.find(i=>i.kind==='truck');
  if(truck){select(truck);return;}
  resetFilters();setKind('cargo');setView('list');setSelected(null);setFilters(true);
  try{
   const {preferences}=await api<{preferences:Preferences}>('preferences');
   if(preferences.vehicle){setBody(preferences.vehicle.body);setMaxWeight(String(preferences.vehicle.weight));}
  }catch{notify('Saqlangan mashina ma’lumotlari olinmadi. Filtrni qo‘lda tanlang.');}
 }
 const loadMore=async()=>{
  if(feedRequest.current||!cursor.current)return;
  const controller=new AbortController();feedRequest.current=controller;
  setLoadingMore(true);const version=feedVersion.current;
  try{
   const r=await api<FeedPage>('listings','GET',undefined,{...JSON.parse(feedKey),cursor:cursor.current},controller.signal);
   if(version!==feedVersion.current)return;
   setItems(current=>{
    const ids=new Set(current.map(item=>item.id));
    return [...current,...presentListings(r.items).filter(item=>!ids.has(item.id))];
   });
   expandedFeed.current=true;cursor.current=r.nextCursor??null;setHasMore(!!cursor.current);
  }catch(e){if(!controller.signal.aborted)notify((e as Error).message);}finally{
   if(feedRequest.current===controller)feedRequest.current=null;
   setLoadingMore(false);
  }
 };
 const cycleSheet=()=>{if(didDrag.current){didDrag.current=false;return;}setSnap(s=>(s+1)%3);};
 const startSheetDrag=(e:ReactPointerEvent<HTMLButtonElement>)=>{drag.current=e.clientY;didDrag.current=false;e.currentTarget.setPointerCapture(e.pointerId);};
 const finishSheetDrag=(e:ReactPointerEvent<HTMLButtonElement>)=>{const delta=e.clientY-drag.current;if(Math.abs(delta)<=35)return;didDrag.current=true;setSnap(s=>Math.max(0,Math.min(2,s+(delta<0?1:-1))));};
 const onCreateAuth=(u:User)=>{setUser(u);closeModal();if(!u.onboarding_complete){setView('profile');notify('Avval telefon va rolingizni tasdiqlang.');}else setModal('create');};
 const selectedTripLocation=selected&&user&&locationState?.id===selected.id?locationState:null;
 const selectedItem=selected&&selectedTripLocation?{...selected,position:selectedTripLocation.position,gps_at:selectedTripLocation.gps_at}:selected;
 const baseMapItems=[...visible,...liveDrivers.filter(driver=>!visible.some(item=>item.id===driver.id))];
 const mapItems=selectedItem
  ?baseMapItems.some(i=>i.id===selectedItem.id)?baseMapItems.map(i=>i.id===selectedItem.id?selectedItem:i):[...baseMapItems,selectedItem]
  :baseMapItems;
 return <div className="app-shell"><aside className="rail"><button className="brand-mark" aria-label="E-Logistika bosh sahifa" onClick={()=>navigate('map')}><img src="/icon.svg" alt="E-Logistika"/></button><nav><Nav icon={<Package/>} label="E’lonlar" active={view==='list'} onClick={()=>navigate('list')}/><Nav icon={<MapIcon/>} label="Xarita" active={view==='map'} onClick={()=>navigate('map')}/><Nav icon={<Truck/>} label="Reyslarim" active={view==='trips'} onClick={()=>navigate('trips')}/><Nav icon={<Bookmark/>} label="Saqlangan" active={view==='saved'} onClick={()=>navigate('saved')}/><Nav icon={<UserRound/>} label="Profil" active={view==='profile'} onClick={()=>navigate('profile')}/></nav><div className="rail-bottom"><button className="icon-button" aria-label={dark?'Kunduzgi rejim':'Tungi rejim'} onClick={()=>setDark(!dark)}>{dark?<Sun size={21}/>:<Moon size={21}/>}</button><button className="icon-button" aria-label="Loyiha haqida" onClick={()=>setModal('about')}><Info size={21}/></button></div></aside>
 <header className="header"><div className="wordmark"><img src="/icon.svg" alt=""/>E-<span>Logistika</span></div><span className="header-divider"/><p>Yuk va transportni birlashtiruvchi raqamli platforma</p><div className="header-actions"><span className={`connection ${offline?'offline':''}`}><i/>{offline?'Oflayn':demo?'Namuna rejimi' :expandedFeed.current?'Qo‘shimcha sahifalar ochiq':'Har 30 soniyada yangilanadi'}</span><button className="primary" onClick={()=>setModal('create')}><Plus size={18}/> <span>E’lon berish</span></button><button className="avatar" aria-label="Profilni ochish" onClick={()=>navigate('profile')}>{user?user.name.charAt(0):<UserRound size={21}/>}</button></div></header>
 <main className={`main ${showMap?'map-view':'page-view'} ${view==='map'?'dedicated-map':'dedicated-list'}`}>
 {showMap?<>{view==='map'&&<Suspense fallback={<div className="map-loading">Xarita tayyorlanmoqda…</div>}><LogisticsMap items={mapItems} selected={selectedItem} onSelect={select} dark={dark} feedKey={feedKey} ownerId={user?.id} showCard={!detailOpen} saved={!!selected&&saved.includes(selected.id)} onSave={()=>{if(selected)toggleSave(selected.id);}} onOpenDetails={()=>setDetailOpen(true)} onDismiss={()=>{setSelected(null);setDetailOpen(false);}} detailError={detailError} onRetryDetails={()=>retryDetail(n=>n+1)}/></Suspense>}
 <div className="map-status">{demo?<><Info size={15}/> Demo ma’lumotlar · haqiqiy e’lon emas</>:stale?<><WifiOff size={15}/> Oxirgi saqlangan e’lonlar</>:<><i className="dot green"/> O‘zbekiston bo‘ylab</>}</div>
 {view==='map'&&<nav className="mobile-map-actions" aria-label="Xarita tezkor amallari">
  <button type="button" className={mapToolsOpen?'active':''} onClick={()=>setMapToolsOpen(open=>!open)} aria-label="Qidiruv va filtrlarni ochish" aria-expanded={mapToolsOpen}><SlidersHorizontal size={20}/><span>Filtr</span>{filterCount>0&&<b>{filterCount}</b>}</button>
  {user&&<button type="button" onClick={()=>void showRelevant()} aria-label={user.role==='shipper'?'Yukimga mos mashinalar':'Menga mos yuklar'}><Navigation size={20}/><span>Mos</span></button>}
  <button type="button" className={near?'active':''} onClick={()=>{if(near){setNear(null);return;}if(!navigator.geolocation){notify('GPS mavjud emas.');return;}navigator.geolocation.getCurrentPosition(p=>{setNear([p.coords.longitude,p.coords.latitude]);setFrom('');notify('Sizga yaqin e’lonlar ko‘rsatildi.');},()=>notify('GPS ruxsatini tekshiring.'),{enableHighAccuracy:true,timeout:15000,maximumAge:30000});}} aria-label={near?'Yaqinlik filtrini o‘chirish':'Menga yaqin e’lonlarni ko‘rsatish'}><LocateFixed size={20}/><span>Yaqin</span></button>
  <button type="button" onClick={()=>{setMapToolsOpen(false);setView('list');}} aria-label="E’lonlarni ro‘yxatda ochish"><Menu size={20}/><span>Ro‘yxat</span></button>
 </nav>}
 <section className={`search-panel snap-${snap} ${selected?'has-selection':''} ${mapToolsOpen?'mobile-open':''}`}><button className="sheet-handle" aria-label="Panel balandligini almashtirish" onClick={cycleSheet} onPointerDown={startSheetDrag} onPointerUp={finishSheetDrag}><span/></button>
 <div className="search-heading"><div><h1>{view==='saved'?'Saqlangan e’lonlar':'Yukingizga yo‘l toping'}</h1><p>{view==='saved'?'Yoqtirgan yo‘nalishlaringiz shu yerda.':'Yo‘nalish va sig‘im bo‘yicha qidiring.'}</p></div>{view==='map'&&<button type="button" className="mobile-map-panel-close icon-button" onClick={()=>setMapToolsOpen(false)} aria-label="Filtr panelini yopish"><X size={20}/></button>}</div>
 {user&&view!=='saved'&&<button className="suggest-matches secondary small" type="button" onClick={()=>void showRelevant()}><Navigation size={15}/> {user.role==='shipper'?'Yukimga mos mashinalar':'Menga mos yuklar'}</button>}
 <div className="search-content"><div className="segmented kind-tabs"><button className={kind==='cargo'?'active':''} onClick={()=>{chooseKind('cargo');setSelected(null);}}><Package size={19}/> Yuklar</button><button className={kind==='truck'?'active':''} onClick={()=>{chooseKind('truck');setSelected(null);}}><Truck size={19}/> Mashinalar</button></div>
 <div className="route-inputs"><div><label htmlFor="from">Qayerdan</label><div className="select-with-icon"><MapIcon size={17}/><select id="from" value={from} onChange={e=>setFrom(e.target.value)}><option value="">Barcha hududlar</option>{Object.keys(cities).map(k=><option key={k}>{k}</option>)}</select></div></div><button className="swap-button" aria-label="Yo‘nalishni almashtirish" onClick={()=>{setFrom(to);setTo(from);}}><ArrowUpDown size={16}/></button><div><label htmlFor="to">Qayerga</label><div className="select-with-icon"><Navigation size={17}/><select id="to" value={to} onChange={e=>setTo(e.target.value)}><option value="">Barcha yo‘nalishlar</option>{Object.keys(cities).map(k=><option key={k}>{k}</option>)}</select></div></div></div>
 <div className="nearby-search"><button className="secondary small" type="button" onClick={()=>{if(!navigator.geolocation){notify('GPS mavjud emas.');return;}navigator.geolocation.getCurrentPosition(p=>{setNear([p.coords.longitude,p.coords.latitude]);setFrom('');notify('Yuk olish joyi sizga yaqin e’lonlar ko‘rsatilmoqda.');},()=>notify('GPS ruxsatini tekshiring.'),{timeout:15000});}}>Menga yaqin</button><select aria-label="Yaqinlik masofasi" value={radius} onChange={e=>setRadius(e.target.value)}>{[10,30,50,100].map(k=><option key={k} value={k}>{k} km</option>)}</select>{near&&<button className="text-button" onClick={()=>setNear(null)}>Yaqinlikni bekor qilish</button>}</div><div className="quick-filters">{[['all','Barchasi'],['dogruz','Dogruz'],['cash','Naqd'],['urgent','Shoshilinch']].map(([key,label])=><button key={key} className={chip===key?'active':''} onClick={()=>setChip(key)}>{key==='dogruz'&&<Plus size={13}/>} {label}</button>)}<button className={filters||filterCount?'filter-toggle active':'filter-toggle'} aria-label="Kengaytirilgan filtrlar" aria-expanded={filters} onClick={()=>setFilters(!filters)}><SlidersHorizontal size={16}/>{filterCount>0&&filterCount}</button></div>
 {filters&&<div className="advanced-filters"><div className="search-field"><Search size={17}/><input placeholder="Yuk yoki shahar qidirish" aria-label="Matn bo‘yicha qidirish" value={query} onChange={e=>setQuery(e.target.value)}/></div><div className="form-grid"><Field label="Kuzov"><select value={body} onChange={e=>setBody(e.target.value)}><option value="">Barchasi</option>{Object.entries(bodies).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></Field><Field label="To‘lov"><select value={payment} onChange={e=>setPayment(e.target.value)}><option value="">Barchasi</option>{Object.entries(payments).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></Field></div><Field label={kind==='truck'?'Minimal bo‘sh sig‘im (t)':'Maksimal yuk vazni (t)'}><input type="number" min="0.01" max="100" step="0.1" placeholder="Cheklanmagan" value={maxWeight} onChange={e=>setMaxWeight(e.target.value)}/></Field><label className="check"><input type="checkbox" checked={verified} onChange={e=>setVerified(e.target.checked)}/> Faqat tasdiqlanganlar</label><button className="text-button" onClick={resetFilters}>Filtrlarni tozalash</button></div>}
 <div className="results-toolbar"><span><strong>{visible.length}</strong> ta {kind==='cargo'?'yuk':'mashina'}</span><select aria-label="Saralash" value={sort} onChange={e=>setSort(e.target.value)}><option value="new">Yangi e’lonlar</option><option value="price">Arzon narx</option><option value="price_desc">Yuqori narx</option><option value="weight">Katta vazn</option></select></div>
 {error&&<div className="feed-error"><p>{error}</p><button className="text-button" onClick={()=>void refresh()}><RefreshCw size={14}/> Qayta urinish</button></div>}
 {view==='map'&&<div className="map-feed-summary" role="status"><span>{loading?'E’lonlar yuklanmoqda…':visible.length?`${visible.length}${hasMore?'+':''} ta ${kind==='cargo'?'yuk':'mashina'} topildi`:`Bu filtrlarda ${kind==='cargo'?'yuk':'mashina'} topilmadi`}</span>{!loading&&!visible.length&&<p>Boshqa e’lon turini tanlang yoki filtrlarni tozalang.</p>}<div><button type="button" className="text-button" onClick={resetFilters}>Filtrlarni tozalash</button><button type="button" className="text-button" onClick={()=>setView('list')}>Ro‘yxatni ochish <ChevronRight size={14}/></button></div>{hasMore&&<button type="button" className="secondary small full" disabled={loadingMore} onClick={()=>void loadMore()}>{loadingMore?'Yuklanmoqda…':'Yana e’lonlarni ko‘rsatish'}</button>}</div>}
 <div className="results-list">{loading?<div className="list-loading">E’lonlar yuklanmoqda…</div>:!visible.length?<Empty icon={<Search/>} title={view==='saved'?'Saqlangan e’lon topilmadi':'Hozircha mos e’lon yo‘q'} text={view==='saved'?'Boshqa tur yoki hududni tanlang. E’londagi xatcho‘p belgisini bosib saqlang.':'Filtrlarni o‘zgartiring yoki birinchi e’lonni joylang.'}/>:visible.map(i=><ListingRow key={i.id} item={i} selected={selected?.id===i.id} onSelect={()=>select(i)} saved={saved.includes(i.id)} onSave={()=>toggleSave(i.id)}/>)}{hasMore&&<button className="secondary full" disabled={loadingMore} onClick={()=>void loadMore()}>{loadingMore?'Yuklanmoqda…':'Yana e’lonlarni yuklash'}</button>}{expandedFeed.current&&<button className="text-button full" type="button" onClick={()=>void refresh(true)}><RefreshCw size={14}/> Ro‘yxatni yangilash</button>}</div>
 <div className="panel-footer"><ShieldCheck size={15}/><span>Hamkorni tanlang. Shartlarni kelishing.</span></div></div></section>
  {selected&&detailOpen&&(!demo&&!selected.route.length
   ?<section className="feed-error listing-detail-status" role="status"><p>{detailError||'Marshrut va e’lon tafsilotlari yuklanmoqda…'}</p>{detailError&&<button className="text-button" onClick={()=>retryDetail(n=>n+1)}><RefreshCw size={14}/> Qayta urinish</button>}<button className="text-button" onClick={()=>setSelected(null)}>Yopish</button></section>
   :<Detail key={selected.id+':'+(user?.id||'guest')} item={selectedItem??selected} user={user} demo={demo} saved={saved.includes(selected.id)} onSave={()=>toggleSave(selected.id)} onClose={()=>setDetailOpen(false)} onOffer={()=>requireUser(()=>setModal('offer'))} onLogin={()=>setModal('auth')} onReport={()=>requireUser(()=>setModal('report'))} onMessage={notify} matches={matches} backhaul={backhaul} matchLoading={matchLoading} onSelect={select} onLocate={selected.kind==='truck'&&user&&!demo?()=>requestLocation(n=>n+1):undefined}/>)}
 </>:user?<Dashboard key={user.id} tab={view} onEdit={item=>{setListingSeed({item,reverse:false,edit:true});setModal('create');}} focusBooking={focusBooking||undefined} onDuplicate={(item,reverse)=>{setListingSeed({item,reverse});setModal('create');}} user={user} mine={mine} onReload={reloadAll} onCreate={()=>setModal('create')} onSelect={i=>{setView('map');select(i);}} onMessage={notify} onUser={updateUser} onLogout={()=>void logout()}/>:null}
 </main>
 <nav className="mobile-nav"><Nav icon={<Package/>} label="E’lonlar" active={view==='list'} onClick={()=>navigate('list')}/><Nav icon={<MapIcon/>} label="Xarita" active={view==='map'} onClick={()=>navigate('map')}/><button className="mobile-create" onClick={()=>setModal('create')}><Plus size={23}/><span>E’lon</span></button><Nav icon={<Truck/>} label="Reyslarim" active={view==='trips'} onClick={()=>navigate('trips')}/><Nav icon={<UserRound/>} label="Profil" active={view==='profile'} onClick={()=>setMore(!more)}/></nav>
 {more&&<div className="mobile-menu"><button onClick={()=>navigate('profile')}><UserRound size={18}/> Profil</button><button onClick={()=>navigate('saved')}><Bookmark size={18}/> Saqlangan e'lonlar</button><button onClick={()=>setDark(!dark)}>{dark?<Sun size={18}/>:<Moon size={18}/>} Rang rejimini almashtirish</button><button onClick={()=>{setMore(false);setModal('about');}}><Info size={18}/> Loyiha haqida</button></div>}
 {toast&&<div className="toast" role="status"><Info size={18}/><span>{toast}</span><button aria-label="Xabarni yopish" onClick={()=>setToast('')}><X size={17}/></button></div>}
 {modal&&(
  <Modal
   title={{
    auth:'E-Logistika hisobingiz',
    create:"Yangi e’lon",
    offer:'Hamkorlik taklifi',
    report:'Shikoyat yuborish',
    about:'E-Logistika haqida',
    'set-password':'Kirish parolini o‘rnating',relevant:'E’loningizga mos takliflar'
   }[modal]}
   onClose={closeModal}
   wide={modal==='create'}
   dismissible={true}
  >
   {modal==='relevant'&&<RelevantListings mine={mine} onSelect={i=>{closeModal();setView('list');select(i);setDetailOpen(true);}}/>}
   {modal==='auth'&&<AuthForm onAuth={onAuth} demo={demo} testLoginEnabled={testLoginEnabled}/>} 
   {modal==='create'&&(user||demo
    ?<ListingForm user={user} demo={demo} seed={listingSeed} onCreated={onListingCreated}/>
    :<AuthForm demo={demo} testLoginEnabled={testLoginEnabled} onAuth={onCreateAuth}/>
   )}
   {modal==='offer'&&selected&&<OfferForm selected={selected} mine={mine} user={user} onCreate={()=>setModal('create')} onDone={()=>{closeModal();reloadAll();notify("Taklif yuborildi. Javobni Reyslarim bo’limida kuzating.");}}/>}
   {modal==='report'&&selected&&<ReportForm item={selected} onDone={()=>{closeModal();notify('Shikoyat administratorga yuborildi.');}}/>}
   {modal==='set-password'&&<SetPasswordForm onSaved={u=>{setUser(u);closeModal();notify('Parol saqlandi. Endi brauzerdan ham kira olasiz.');}}/>}
   {modal==='about'&&(
    <div className="about">
     <img src="/icon.svg" width="64" alt="E-Logistika logotipi"/>
     <h3>Yukingizga yo’l toping.</h3>
     <p>E-Logistika - yuk egalari, haydovchilar va dispetcherlar uchun O’zbekiston logistika platformasi.</p>
     <p>Yuk va mashinalarni xaritada toping, to’g’ridan-to’g’ri bog’laning, yo’l-yo’lakay dogruz oling va reyslarni boshqaring.</p>
     <div className="notice">{demo
      ?"Hozir demo rejimi. Barcha e’lonlar namuna; bazaga yozilmaydi."
      :"E’lonlar foydalanuvchilar tomonidan joylanadi. Narx va xizmat shartlarini hamkor bilan kelishing."
     }</div>
     <p className="fine">Platforma to’lov qabul qilmaydi. Bank kartasi yoki parolni e’lonlarda yozmang. GPS faqat "GPS ulash" yoqilgan faol reysda yuboriladi. Xarita ro’yxati 30 soniyada yangilanadi.</p>
    </div>
   )}
  </Modal>
 )}
 </div>;
}
function Nav({icon,label,active,onClick}:{icon:ReactNode;label:string;active:boolean;onClick:()=>void}){return <button className={`nav-item ${active?'active':''}`} aria-current={active?'page':undefined} onClick={onClick}>{icon}<span>{label}</span></button>;}
function ListingRow({item:i,selected,onSelect,saved,onSave}:{item:Listing;selected:boolean;onSelect:()=>void;saved:boolean;onSave:()=>void}){
 const price=listingPriceLabel(i);
 return <article className={`listing-row ${selected?'selected':''}`}><button className="listing-main" onClick={onSelect}><span className={`listing-symbol ${i.kind}`}>{i.kind==='cargo'?<Package size={23}/>:<Truck size={23}/>}</span><span className="listing-copy"><span className="listing-route">{i.origin} <span>➜</span> {i.destination}</span><strong>{i.title}</strong><span className="listing-meta">{i.kind==='truck'?i.free_weight:i.weight} t {i.kind==='truck'?'bo‘sh':''}<i/> {bodies[i.body]} <i/> {payments[i.payment]}</span><span className="listing-owner">{i.verified&&<ShieldCheck size={12}/>} {roles[i.owner_role]}{i.urgent&&<b>Shoshilinch</b>}</span></span><span className="listing-price">{price}<ChevronRight size={16}/></span></button><button className={`save-row ${saved?'saved':''}`} aria-label={saved?'Saqlanganlardan olib tashlash':'E’lonni saqlash'} onClick={onSave}><Bookmark size={15} fill={saved?'currentColor':'none'}/></button></article>;
}
function Detail({item:i,user,demo,saved,onSave,onClose,onOffer,onLogin,onReport,onMessage,matches,backhaul,matchLoading,onSelect,onLocate}:{item:Listing;user:User|null;demo:boolean;saved:boolean;onSave:()=>void;onClose:()=>void;onOffer:()=>void;onLogin:()=>void;onReport:()=>void;onMessage:(s:string)=>void;matches:{cargo:Listing;detour:number}[];backhaul:Listing[];matchLoading:boolean;onSelect:(i:Listing)=>void;onLocate?:()=>void}){
 const [contact,setContact]=useState(''),[busy,setBusy]=useState(false),[trackingBusy,setTrackingBusy]=useState(false),[expanded,setExpanded]=useState(i.owner_id===user?.id&&i.kind==='truck');
 const priceLabel=listingPriceLabel(i);
 const getContact=async()=>{if(demo){onMessage('Namuna e’lonida haqiqiy telefon raqami yo‘q.');return;}if(!user){onLogin();return;}setBusy(true);try{const r=await api<{phone:string}>('contact','GET',undefined,{id:i.id});if(!r.phone)onMessage('E’lon egasi telefonini hali kiritmagan.');else setContact(r.phone);}catch(e){onMessage((e as Error).message);}finally{setBusy(false);}};
 const openTelegramChat=async()=>{if(demo){onMessage("Namuna e'lonida haqiqiy Telegram profili yo'q.");return;}if(!user){onLogin();return;}setBusy(true);try{const {telegram_link}=await api<{telegram_link:string}>('telegram-contact','POST',{id:i.id});onMessage("Murojaatingiz e'lon egasiga yetkazildi.");if(!telegram_link)return;const app=telegram();if(app?.initData&&app.openTelegramLink&&telegram_link.startsWith('https://t.me/'))app.openTelegramLink(telegram_link);else if(window.__ELOGISTIKA_MOBILE__){window.FlutterBridge?.postMessage(JSON.stringify({type:'open-external',url:telegram_link}));}else window.location.assign(telegram_link);}catch(e){onMessage((e as Error).message);}finally{setBusy(false);}};
 const startTracking=async()=>{setTrackingBusy(true);try{const r=await api<{token:string;upload_url:string;listing_id:string}>('tracking-session','POST',{listing_id:i.id,visibility:'market'});if(window.__ELOGISTIKA_MOBILE__)startNativeTracking(r.upload_url,r.token,r.listing_id);else if(!startBrowserTracking(r.upload_url,r.token,onMessage))throw new Error("Qurilmada GPS xizmati mavjud emas.");onMessage(window.__ELOGISTIKA_MOBILE__?'Jonli kuzatuv yoqildi. Ilova yopilganda ham ishlaydi.':"Jonli kuzatuv yoqildi. Brauzer sahifasi ochiq turganda joylashuv yangilanadi.");}catch(e){onMessage((e as Error).message);}finally{setTrackingBusy(false);}};
 const stopTracking=async()=>{setTrackingBusy(true);try{await api('tracking-session','DELETE',{listing_id:i.id});stopNativeTracking();stopBrowserTracking();onMessage("Jonli kuzatuv to'xtatildi.");}catch(e){onMessage((e as Error).message);}finally{setTrackingBusy(false);}};
 return <section className={`detail-panel ${expanded?'expanded':''}`} aria-label="E’lon tafsilotlari"><div className="detail-head"><span className={`listing-symbol ${i.kind}`}>{i.kind==='truck'?<Truck size={26}/>:<Package size={26}/>}</span><div><span>{i.origin} → {i.destination}</span><h2>{i.title}</h2></div><button className="icon-button" aria-label="E’lonni saqlash" onClick={onSave}><Bookmark size={18} fill={saved?'currentColor':'none'}/></button><button className="icon-button" aria-label="Tafsilotlarni yopish" onClick={onClose}><X size={20}/></button></div>
 <div className="detail-scroll">{i.kind==='truck'&&<div className="capacity"><div><span>Eng band segmentdagi bo‘sh sig‘im</span><strong>{i.free_weight} <small>/ {i.weight} t</small></strong></div><progress aria-label="Bo‘sh sig‘im" value={i.free_weight} max={i.weight}/><small>{i.free_volume} m³ · {i.free_length} m. Tanlangan yuk uchun har bir segment alohida tekshiriladi.</small></div>}
 <div className="detail-specs"><div><Weight size={18}/><small>{i.kind==='cargo'?(i.cargo_lots&&i.cargo_lots.length>1?'Eng katta yuklama':'Yuk vazni'):'Ajratilgan sig‘im'}</small><strong>{i.weight} t</strong></div><div><Truck size={18}/><small>Kuzov turi</small><strong>{bodies[i.body]}</strong></div><div><Banknote size={18}/><small>To‘lov</small><strong>{payments[i.payment]}</strong></div></div>
 <button className="expand-detail" onClick={()=>setExpanded(!expanded)}>{expanded?'Tafsilotlarni qisqartirish':'Barcha tafsilotlar va yo‘nalish'}<ChevronRight size={16}/></button>
 <div className="detail-extra"><div className="detail-owner"><div className="avatar">{i.owner_name?.charAt(0)||'Y'}</div><div><strong>{i.owner_name||user?.name||'Foydalanuvchi'}</strong><small>{roles[i.owner_role]||'E’lon egasi'} {i.verified&&'· Profil tekshirilgan'}</small><small>{i.phone_verified?'Telefon tasdiqlangan · ':''}{i.completed_trips!==undefined?i.completed_trips+' ta yakunlangan reys':''}</small></div>{i.rating&&<span className="rating"><Star size={15}/> {i.rating}</span>}</div><dl><div><dt>Jo‘nash</dt><dd>{prettyDate(i.departure)}</dd></div><div><dt>Hajm / uzunlik</dt><dd>{i.volume} m³ / {i.length} m</dd></div><div><dt>To‘lov muddati</dt><dd>{i.payment_term}</dd></div><div><dt>Yuklash</dt><dd>{{rear:'Orqadan',side:'Yondan',top:'Tepadan'}[i.loading]}</dd></div><div><dt>Masofa</dt><dd>{i.route_kind==='approximate'?'Taxminiy ':''}{i.distance_km} km</dd></div>{i.kind==='truck'&&<div><dt>GPS yangilanishi</dt><dd>{i.gps_at?prettyDate(i.gps_at):'Hali yuborilmagan'}</dd></div>}{i.plate&&<div><dt>Davlat raqami</dt><dd>{i.plate}</dd></div>}{i.body==='ref'&&<div><dt>Harorat</dt><dd>{i.temp_min} … {i.temp_max} °C</dd></div>}</dl>{i.route_kind==='approximate'&&<p className="fine notice">Bu eski e’londagi masofa taxminiy. Xaritada yo‘l marshruti qayta hisoblanadi; eski yozuvdagi masofa avtomatik o‘zgarmaydi.</p>}<RouteDetails item={i}/><p className="description">{i.description||'Qo‘shimcha tavsif kiritilmagan.'}</p>{i.kind==='truck'&&<><h3 className="subheading">Yo‘l ustidagi dogruz <span>{matches.length}</span></h3>{matchLoading?<p className="fine">Mos yuklar qidirilmoqda…</p>:!user&&!demo?<button className="text-button" onClick={onLogin}>Mos yuklarni ko‘rish uchun kiring</button>:!matches.length?<p className="fine">Hozircha sig‘im, kuzov va yo‘nalishga mos yuk yo‘q.</p>:matches.map(m=><button className="match-row" key={m.cargo.id} onClick={()=>onSelect(m.cargo)}><span><strong>{m.cargo.origin} → {m.cargo.destination}</strong><small>{m.cargo.weight} t · taxminiy +{m.detour} km</small></span><b>{money(m.cargo.price)}</b></button>)}{backhaul.length>0&&<><h3 className="subheading">Qaytish yuki nomzodlari</h3><p className="fine">Hozirgi reys tugagach, qaytish uchun yangi transport e’loni yarating. Vaqt va moslikni alohida kelishing.</p>{backhaul.map(b=><button className="match-row" key={b.id} onClick={()=>onSelect(b)}><span>{b.origin} → {b.destination}<small>{b.weight} t</small></span><b>{money(b.price)}</b></button>)}</>}</>}
 {i.photos?.length? <div className="photo-grid">{i.photos.map((src,n)=><img src={src} alt={'E’lon rasmi '+(n+1)} key={n}/>)}</div>:null}{user&&!demo&&<Questions user={user} listing={i}/>}<button className="text-button muted" onClick={onReport}><Flag size={14}/> E’lon ustidan shikoyat</button></div></div>
 {i.kind==='truck'&&i.owner_id===user?.id&&<div className="tracking-owner-actions"><button type="button" className="primary small" disabled={trackingBusy} onClick={()=>void startTracking()}><LocateFixed size={16}/>{trackingBusy?'Kutilmoqda…':'Mashinam xaritada ko‘rinsin'}</button><button type="button" className="text-button" disabled={trackingBusy} onClick={()=>void stopTracking()}>Kuzatuvni to‘xtatish</button><small>Ommaviy xaritada joylashuv taxminan ko‘rsatiladi. Tasdiqlangan reysda yuk egasiga aniq harakat ochiladi.</small></div>}
 {onLocate&&<button type="button" className="secondary small trip-position-action" onClick={onLocate}><LocateFixed size={16}/> Reys joylashuvi</button>}
 <div className="detail-bottom"><div className="detail-price"><small>{i.price?'Taklif narxi':'Narx'}</small><strong>{priceLabel}</strong></div>{i.owner_id===user?.id?<span className="owner-listing-label">O‘zingizning e’loningiz</span>:<button className="primary telegram-contact" disabled={busy} onClick={()=>void openTelegramChat()}><Navigation size={16}/>{busy?'Ochilmoqda…':'Telegramda bog‘lanish'}</button>}</div>{i.owner_id!==user?.id&&<div className="detail-secondary-actions">{contact?<a className="secondary" href={`tel:${contact}`}><Phone size={16}/>{contact}</a>:<button className="secondary" disabled={busy} onClick={()=>void getContact()}><Phone size={16}/>Kelishuv telefoni</button>}<button className="offer-button" onClick={()=>{if(demo){onMessage('Namuna e’loniga taklif yuborilmaydi. Avval Neon bazasini ulang.');return;}onOffer();}}> {i.kind==='cargo'?'Transport taklif qilish':'Yuk taklif qilish'} <ChevronRight size={15}/></button></div>}
 </section>;
}
function ReportForm({item,onDone}:{item:Listing;onDone:()=>void}){const [reason,setReason]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);return <form className="form-stack" onSubmit={async e=>{e.preventDefault();setBusy(true);try{await api('reports','POST',{listing_id:item.id,reason});onDone();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}><p><strong>{item.title}</strong> · {item.origin} → {item.destination}</p><Field label="Sabab va vaziyat"><textarea minLength={10} maxLength={1500} rows={5} required value={reason} onChange={e=>setReason(e.target.value)} placeholder="Nima bo‘lganini batafsil yozing. Shaxsiy maxfiy ma’lumotlarni qo‘shmang."/></Field><ErrorText error={error}/><button className="primary" disabled={busy}>Shikoyat yuborish</button></form>;}
