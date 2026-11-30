import { Fragment, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, LocateFixed, MapPin, Plus, Route, Search, Trash2, Waypoints, Minus, Maximize2 } from 'lucide-react';
import { api, ApiError } from './client';
import { routeBounds } from './Map';
import { loadYandexMaps, type YandexApi } from './yandex';
import { routeKey } from './listingDraft';
import { cities, distance, pointSchema, routePointsFromStops, type Point, type RouteGuide, type Stop } from './domain';
export type { Stop } from './domain';

type RoutePreview={route:Point[];route_kind:'road';distance_km:number};
type EditMode='stops'|'guides';
type Props={
 stops:Stop[];
 onChange:(stops:Stop[])=>void;
 guides:RouteGuide[];
 onGuidesChange:(guides:RouteGuide[])=>void;
 demo?:boolean;
 onReadyChange?:(ready:string|null)=>void;
};

export default function RouteEditor({stops,onChange,guides,onGuidesChange,demo=false,onReadyChange}:Props){
 const [active,setActive]=useState(0),[query,setQuery]=useState(''),[results,setResults]=useState<Stop[]>([]);
 const [error,setError]=useState(''),[routeError,setRouteError]=useState(''),[busy,setBusy]=useState(false),[routing,setRouting]=useState(false);
 const [preview,setPreview]=useState<RoutePreview|null>(null),[ready,setReady]=useState(false),[mapAttempt,setMapAttempt]=useState(0),[mapError,setMapError]=useState('');
 const [mode,setMode]=useState<EditMode>('stops'),[guideSegment,setGuideSegment]=useState(0),[editingGuide,setEditingGuide]=useState<number|null>(null);
 const root=useRef<HTMLDivElement>(null),map=useRef<any>(null),sdk=useRef<YandexApi|null>(null),entities=useRef<any[]>([]);
 const latest=useRef({stops,guides,active,mode,guideSegment,editingGuide,onChange,onGuidesChange});
 latest.current={stops,guides,active,mode,guideSegment,editingGuide,onChange,onGuidesChange};
 const revision=useRef(0),request=useRef<AbortController|null>(null),searchRequest=useRef<AbortController|null>(null),blocked=useRef(false);
 const mounted=useRef(true),readyCallback=useRef(onReadyChange);readyCallback.current=onReadyChange;
 const pointKey=routeKey(routePointsFromStops(stops,guides));
 const currentKey=useRef(pointKey);currentKey.current=pointKey;
 const selectionKey=`${mode}:${active}:${guideSegment}:${editingGuide}`;
 const currentSelection=useRef(selectionKey);currentSelection.current=selectionKey;
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;revision.current++;request.current?.abort();searchRequest.current?.abort();};},[]);
 useEffect(()=>{searchRequest.current?.abort();setBusy(false);setResults([]);},[selectionKey,query]);

 function choose(point:Point,label?:string,index=latest.current.active){
  if(!pointSchema.safeParse(point).success){setError('Tanlangan nuqta xizmat hududidan tashqarida.');return;}
  const current=latest.current;
  if(current.mode==='guides'){
   if(current.editingGuide==null&&current.guides.length>=20){setError("Yo'lni burish nuqtalari 20 tadan oshmasin.");return;}
   const next=current.editingGuide==null
    ?[...current.guides,{point,segment:current.guideSegment}]
    :current.guides.map((guide,i)=>i===current.editingGuide?{point,segment:current.guideSegment}:guide);
   const routePoints=routePointsFromStops(current.stops,next);
   if(routePoints.slice(1).some((candidate,i)=>distance(routePoints[i],candidate)<.05)){setError('Yo‘nalish nuqtasini qo‘shni nuqtadan kamida 50 metr uzoqroq belgilang.');return;}
   latest.current.guides=next;latest.current.editingGuide=null;current.onGuidesChange(next);setEditingGuide(null);setError('');return;
  }
  const next=current.stops.map((stop,i)=>i===index?{...stop,point,label:label||stop.label}:stop);
  latest.current.stops=next;current.onChange(next);setError('');
 }
 function focusStop(index:number){setMode('stops');setEditingGuide(null);setActive(index);map.current?.update({location:{center:latest.current.stops[index].point,zoom:13,duration:350}});}
 function insertAfter(index:number){
  if(stops.length>=12)return;
  const before=stops[index],after=stops[index+1];if(!before||!after)return;
  const point:Point=[(before.point[0]+after.point[0])/2,(before.point[1]+after.point[1])/2];
  onChange([...stops.slice(0,index+1),{label:'Oraliq bekat',point,note:''},...stops.slice(index+1)]);
  setMode('stops');setEditingGuide(null);setActive(index+1);map.current?.update({location:{center:point,zoom:10,duration:350}});
 }
 function move(index:number,delta:number){const next=[...stops];[next[index],next[index+delta]]=[next[index+delta],next[index]];onChange(next);setMode('stops');setEditingGuide(null);setActive(index+delta);}
 function remove(index:number){const next=stops.filter((_,i)=>i!==index);onChange(next);setMode('stops');setEditingGuide(null);setActive(Math.max(0,Math.min(index,next.length-1)));}
 function startGuideMode(segment=guideSegment){setGuideSegment(Math.max(0,Math.min(segment,stops.length-2)));setEditingGuide(null);setMode('guides');setResults([]);setError('');}
 function editGuide(index:number){const guide=guides[index];if(!guide)return;setGuideSegment(guide.segment);setEditingGuide(index);setMode('guides');setError('');map.current?.update({location:{center:guide.point,zoom:14,duration:350}});}
 function removeGuide(index:number){onGuidesChange(guides.filter((_,i)=>i!==index));if(editingGuide===index)setEditingGuide(null);}
 function segmentLabel(segment:number){return `${stops[segment]?.label||segment+1} → ${stops[segment+1]?.label||segment+2}`;}
 async function calculate(manual=false){
  if(blocked.current&&!manual)return;
  if(manual)blocked.current=false;
  request.current?.abort();
  const controller=new AbortController();request.current=controller;
  const version=++revision.current,points=routePointsFromStops(latest.current.stops,latest.current.guides),key=routeKey(points);
  const isCurrent=()=>mounted.current&&!controller.signal.aborted&&version===revision.current&&key===currentKey.current;
  setRouting(true);setRouteError('');setPreview(null);readyCallback.current?.(null);
  try{
   if(demo)throw new Error('Demo rejimida marshrut hisoblanmaydi va e’lon saqlanmaydi. Hisobingizga kirib foydalaning.');
   const result=await api<RoutePreview>('route-preview','POST',{points},{},controller.signal);
   if(result.route_kind!=='road'||!Array.isArray(result.route)||result.route.length<2||!Number.isFinite(result.distance_km)||result.distance_km<=0)throw new Error('Marshrut xizmati to‘liq avtomobil yo‘lini qaytarmadi.');
   if(!isCurrent())return;
   setPreview(result);readyCallback.current?.(key);
   map.current?.update({location:{bounds:routeBounds(result.route),duration:500,easing:'ease-in-out'}});
  }catch(error){
   if(!isCurrent())return;
   if(error instanceof ApiError&&(['AUTH','NOT_CONFIGURED','LIMIT'].includes(error.reason||'')||[401,403,429].includes(error.status)))blocked.current=true;
   setRouteError(error instanceof Error?error.message:'Marshrut hisoblanmadi. Qayta urinib ko‘ring.');
  }finally{if(isCurrent())setRouting(false);}
 }

 useEffect(()=>{
  let alive=true;const key=String(import.meta.env.VITE_YANDEX_MAPS_API_KEY||'').trim();
  setMapError('');
  if(!key){setMapError('Xarita xizmati sozlanmagan. Administratorga murojaat qiling.');return;}
  loadYandexMaps(key).then(ymaps=>{
   if(!alive||!root.current)return;sdk.current=ymaps;
   map.current=new ymaps.YMap(root.current,{location:{center:latest.current.stops[0].point,zoom:9}},[
    new ymaps.YMapDefaultSchemeLayer({}),new ymaps.YMapDefaultFeaturesLayer({}),
    new ymaps.YMapListener({layer:'any',onClick:(_object:unknown,event:{coordinates:Point})=>choose(event.coordinates)})
   ]);setReady(true);
  }).catch(e=>{if(alive)setMapError(e.message);});
  return()=>{alive=false;entities.current=[];setReady(false);map.current?.destroy?.();map.current=null;sdk.current=null;};
 },[mapAttempt]);
 useEffect(()=>{
  revision.current++;request.current?.abort();setPreview(null);setRouting(false);readyCallback.current?.(null);
  if(!ready||blocked.current)return;
  const timer=setTimeout(()=>void calculate(),900);
  return()=>{clearTimeout(timer);request.current?.abort();};
 },[pointKey,ready]);
 useEffect(()=>{if(active>=stops.length)setActive(Math.max(0,stops.length-1));if(guideSegment>=stops.length-1)setGuideSegment(Math.max(0,stops.length-2));},[stops.length]);
 useEffect(()=>{
  if(!ready||!map.current||!sdk.current)return;
  const instance=map.current,ymaps=sdk.current;entities.current.forEach(entity=>instance.removeChild(entity));entities.current=[];
  if(preview){const line=new ymaps.YMapFeature({id:'route-editor-road',geometry:{type:'LineString',coordinates:preview.route},style:{stroke:[{color:'rgba(255,255,255,.95)',width:9},{color:'#0967d8',width:5}],simplificationRate:0}});instance.addChild(line);entities.current.push(line);}
  stops.forEach((stop,index)=>{
   const button=document.createElement('button');button.type='button';button.className='route-stop-marker'+(mode==='stops'&&index===active?' selected':'');
   button.textContent=String(index+1);button.setAttribute('aria-label',String(index+1)+'-bekatni tanlash');button.onclick=event=>{event.stopPropagation();focusStop(index);};
   const marker=new ymaps.YMapMarker({coordinates:stop.point,zIndex:mode==='stops'&&index===active?2300:1900},button);instance.addChild(marker);entities.current.push(marker);
  });
  guides.forEach((guide,index)=>{
   const button=document.createElement('button');button.type='button';button.className='route-guide-marker'+(mode==='guides'&&index===editingGuide?' selected':'');
   button.textContent='•';button.setAttribute('aria-label',String(index+1)+'-yo‘nalish nuqtasini tahrirlash');button.onclick=event=>{event.stopPropagation();editGuide(index);};
   const marker=new ymaps.YMapMarker({coordinates:guide.point,zIndex:mode==='guides'&&index===editingGuide?2250:1850},button);instance.addChild(marker);entities.current.push(marker);
  });
 },[pointKey,active,editingGuide,mode,ready,preview]);
 async function search(){
  searchRequest.current?.abort();
  const controller=new AbortController();searchRequest.current=controller;
  const target=currentSelection.current;
  setBusy(true);setError('');
  try{
   if(demo)throw new Error('Demo rejimida shahar ro‘yxati yoki xaritadan foydalaning.');
   const response=await api<{items:Stop[]}>('geocode','GET',undefined,{q:query.trim()},controller.signal);
   if(!mounted.current||controller.signal.aborted||target!==currentSelection.current)return;
   setResults(response.items);if(!response.items.length)setError('Manzil topilmadi. Xaritadan tanlang.');
  }catch(e){if(mounted.current&&!controller.signal.aborted)setError((e as Error).message);}
  finally{if(mounted.current&&!controller.signal.aborted)setBusy(false);}
 }
 function locate(){
  setError('');if(!navigator.geolocation){setError('Joylashuvni aniqlash mavjud emas.');return;}
  const target=currentSelection.current,key=currentKey.current,index=latest.current.active;
  navigator.geolocation.getCurrentPosition(position=>{
   if(!mounted.current||target!==currentSelection.current||key!==currentKey.current)return;
   const point:Point=[position.coords.longitude,position.coords.latitude];
   if(!pointSchema.safeParse(point).success){setError('Aniqlangan joy xizmat hududidan tashqarida.');return;}
   choose(point,undefined,index);map.current?.update({location:{center:point,zoom:15,duration:350}});
  },()=>{if(mounted.current&&target===currentSelection.current)setError('GPS olinmadi. Ruxsatni tekshiring yoki xaritadan tanlang.');},{enableHighAccuracy:true,timeout:15000});
 }
 function zoom(delta:number){if(map.current)map.current.update({location:{zoom:Math.max(4,Math.min(18,map.current.zoom+delta)),duration:200}});}

 return <section className="route-editor">
  <div className="route-editor-intro"><Route/><div><strong>Avtomobil marshruti</strong><p>Ko‘k chiziq Yandex tomonidan avtomobil yo‘llari bo‘ylab chiziladi. Noto‘g‘ri yo‘l tanlansa, uni xaritada oson burishingiz mumkin.</p></div></div>
  <div className="route-edit-switch"><button type="button" className={mode==='stops'?'active':''} onClick={()=>{setMode('stops');setEditingGuide(null);}}><MapPin/> Bekatlar</button><button type="button" className={mode==='guides'?'active':''} onClick={()=>startGuideMode()}><Waypoints/> Yo‘lni o‘zgartirish</button></div>
  {mode==='stops'?<>
   <label className="field"><span>{active+1}-bekat uchun shahar</span><select value="" onChange={e=>{if(e.target.value){choose(cities[e.target.value],e.target.value);map.current?.update({location:{center:cities[e.target.value],zoom:12,duration:350}});}}}><option value="">Shaharni tanlash</option>{Object.keys(cities).map(city=><option key={city}>{city}</option>)}</select><small>Shaharni tanlang, keyin xaritada aniq joyni bosing.</small></label>
   <div className="route-stop-list">{stops.map((stop,index)=><Fragment key={index}>
    <div className={index===active?'route-stop active':'route-stop'}>
     <button type="button" className="route-stop-number" onClick={()=>focusStop(index)} aria-label={String(index+1)+'-bekatni xaritada ko‘rsatish'}>{index+1}</button>
     <div className="route-stop-copy"><input aria-label={'Bekat '+String(index+1)+' manzili'} required minLength={2} maxLength={100} value={stop.label} onFocus={()=>focusStop(index)} onChange={e=>onChange(stops.map((s,i)=>i===index?{...s,label:e.target.value}:s))}/><small>{index===0?'Jo‘nash':index===stops.length-1?'Manzil':'Oraliq bekat'}</small></div>
     <div className="route-stop-actions"><button type="button" disabled={index===0} onClick={()=>move(index,-1)} aria-label="Bekatni yuqoriga"><ArrowUp/></button><button type="button" disabled={index===stops.length-1} onClick={()=>move(index,1)} aria-label="Bekatni pastga"><ArrowDown/></button>{stops.length>2&&<button type="button" className="danger" onClick={()=>remove(index)} aria-label="Bekatni olib tashlash"><Trash2/></button>}</div>
    </div>
    {index<stops.length-1&&<button type="button" className="route-insert" disabled={stops.length>=12} onClick={()=>insertAfter(index)}><Plus/> Shu ikki bekat orasiga bekat qo‘shish</button>}
   </Fragment>)}</div>
   <p className="route-help"><MapPin/> Tahrir qilinadigan bekatni tanlang va xaritada kerakli joyni bosing.</p>
  </>:<div className="route-guide-panel">
   <div className="route-guide-head"><div><strong>Marshrutni kerakli yo‘ldan o‘tkazing</strong><p>Qaysi ikki bekat oralig‘ini o‘zgartirishni tanlang, so‘ng xaritada mashina o‘tishi kerak bo‘lgan yo‘l ustiga bosing.</p></div><button type="button" className="secondary small" onClick={()=>{setMode('stops');setEditingGuide(null);}}><Check/> Tayyor</button></div>
   <label className="field"><span>O‘zgartiriladigan yo‘l qismi</span><select value={guideSegment} onChange={e=>{setGuideSegment(Number(e.target.value));setEditingGuide(null);}}>{stops.slice(0,-1).map((_,index)=><option key={index} value={index}>{segmentLabel(index)}</option>)}</select></label>
   <div className="route-guide-tip"><Waypoints/><span>{editingGuide==null?'Xaritada kerakli avtomobil yo‘li ustiga bosing. Bir nechta nuqta qo‘shish mumkin.':'Tanlangan nuqtaning yangi joyini xaritada bosing.'}</span></div>
   {guides.length>0&&<div className="route-guide-list">{guides.map((guide,index)=><div className={index===editingGuide?'route-guide-item active':'route-guide-item'} key={`${guide.segment}-${index}`}><button type="button" onClick={()=>editGuide(index)}><i>◆</i><span><strong>Yo‘nalish nuqtasi {index+1}</strong><small>{segmentLabel(guide.segment)}</small></span></button><button type="button" className="danger" aria-label="Yo‘nalish nuqtasini o‘chirish" onClick={()=>removeGuide(index)}><Trash2/></button></div>)}</div>}
  </div>}
  <div className="route-search"><label><Search/><input aria-label="Manzil qidirish" placeholder={mode==='guides'?'Yo‘l yoki joyni qidirish':'Shahar, ko‘cha yoki ombor'} value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();if(query.trim().length>=2)void search();}}}/></label><button type="button" className="secondary" disabled={busy||query.trim().length<2} onClick={()=>void search()}>{busy?'Qidirilmoqda':'Qidirish'}</button><button type="button" className="secondary" onClick={locate}><LocateFixed/> Mening joyim</button></div>
  {results.length>0&&<div className="address-results">{results.map((result,index)=><button type="button" className="address-result" key={index} onClick={()=>{choose(result.point,result.label);setResults([]);map.current?.update({location:{center:result.point,zoom:15,duration:350}});}}><MapPin/>{result.label}</button>)}</div>}
  <div className={`route-picker-wrap ${mode==='guides'?'guide-mode':''}`}><div className="route-picker-map" ref={root} aria-label="Bekat va yo‘nalishlarni tanlash xaritasi"/>
   {ready&&<div className="route-map-controls"><button type="button" aria-label="Yaqinlashtirish" onClick={()=>zoom(1)}><Plus/></button><button type="button" aria-label="Uzoqlashtirish" onClick={()=>zoom(-1)}><Minus/></button><button type="button" aria-label="Barcha bekatlarni ko‘rsatish" onClick={()=>map.current?.update({location:{bounds:routeBounds(routePointsFromStops(stops,guides)),duration:350}})}><Maximize2/></button></div>}
   {!ready&&<div className="route-map-state" role="status">{mapError||"Xarita yuklanmoqda…"}{mapError&&<button type="button" className="secondary" onClick={()=>setMapAttempt(value=>value+1)}>Xaritani qayta yuklash</button>}</div>}{mode==='guides'&&<div className="route-map-instruction"><Waypoints/> Kerakli yo‘l ustiga bosing</div>}{routing&&<div className="route-calculating" role="status"><span/> Avtomobil yo‘li hisoblanmoqda…</div>}</div>
  {mode==='stops'&&<label className="field"><span>Darvoza va mo‘ljal</span><input maxLength={300} placeholder="Masalan, 2-darvoza, ombor yonida" value={stops[active]?.note||''} onChange={e=>onChange(stops.map((s,i)=>i===active?{...s,note:e.target.value}:s))}/></label>}
  <div className={preview?'route-result ready':'route-result'}><Route/><div><strong>{preview?String(preview.distance_km)+' km · avtomobil yo‘li':routing?'Marshrut hisoblanmoqda':'Marshrut tayyor emas'}</strong><small>{preview?`Yandex avtomobil yo‘llari bo‘yicha hisoblandi${guides.length?` · ${guides.length} ta yo‘nalish nuqtasi`:''}.`:'Nuqtalarni belgilang yoki qayta hisoblang.'}</small></div><button type="button" className="secondary small" disabled={routing} onClick={()=>void calculate(true)}>{routing?'Kutilmoqda':'Qayta hisoblash'}</button></div>
  {routeError&&<div className="form-error" role="alert">{routeError}</div>}
  {error&&<div className="form-error" role="alert">{error}</div>}
 </section>;
}
