import { mapPointLabel, type Asset } from './workflow';
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, LocateFixed, MapPin, Plus, Route, Search, Trash2, Waypoints, Minus, Maximize2, X } from 'lucide-react';
import { api } from './client';
import { routeBounds } from './yandex';
import { loadYandexMaps, markerContent, type YandexApi } from './yandex';
import { routeKey } from './listingDraft';
import { cities, distance, pointSchema, routePointsFromStops, insertRouteGuide, reorderRouteGuides, type Point, type RouteGuide, type Stop } from './domain';
export type { Stop } from './domain';

import { type RoadRoute } from './roadRoute';
type RouteResult={key:string;attempt:number;choices:RoadRoute[];selected:RoadRoute};
type EditMode='stops'|'guides';
type Props={
 stops:Stop[];
 onChange:(stops:Stop[])=>void;
 guides:RouteGuide[];
 onGuidesChange:(guides:RouteGuide[])=>void;
 demo?:boolean;
 initialRoute?:RoadRoute;
 onReadyChange?:(ready:string|null,route?:RoadRoute)=>void;
};

export default function RouteEditor({stops,onChange,guides,onGuidesChange,demo=false,initialRoute,onReadyChange}:Props){
 const [active,setActive]=useState(0),[query,setQuery]=useState(''),[results,setResults]=useState<Stop[]>([]);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [routing,setRouting]=useState(false),[routeAttempt,setRouteAttempt]=useState(0);
 const selectedRouteId=useRef(initialRoute?.route_id);
 const [routeResult,setRouteResult]=useState<RouteResult|null>(null);
 const lastDrag=useRef(0);
 const fitted=useRef(false);
 const [ready,setReady]=useState(false),[mapAttempt,setMapAttempt]=useState(0),[mapError,setMapError]=useState(''),[mapOpen,setMapOpen]=useState(false);
 const [mode,setMode]=useState<EditMode>('stops'),[guideSegment,setGuideSegment]=useState(0),[editingGuide,setEditingGuide]=useState<number|null>(null);
 const root=useRef<HTMLDivElement>(null),map=useRef<any>(null),sdk=useRef<YandexApi|null>(null);
 const latest=useRef({stops,guides,active,mode,guideSegment,editingGuide,onChange,onGuidesChange});
 latest.current={stops,guides,active,mode,guideSegment,editingGuide,onChange,onGuidesChange};
 const searchRequest=useRef<AbortController|null>(null);
 const mounted=useRef(true),readyCallback=useRef(onReadyChange);readyCallback.current=onReadyChange;
 const pointKey=routeKey(routePointsFromStops(stops,guides));
 // Invalidate geometry during render, before effects can paint an old road.
 const currentResult=routeResult&&routeResult.key===pointKey&&routeResult.attempt===routeAttempt?routeResult:null;
 const choices=currentResult?.choices||[];
 const preview:any=currentResult?.selected||null;
 const currentKey=useRef(pointKey);currentKey.current=pointKey;
 const currentAttempt=useRef(routeAttempt);currentAttempt.current=routeAttempt;
 const selectionKey=`${mode}:${active}:${guideSegment}:${editingGuide}`;
 const currentSelection=useRef(selectionKey);currentSelection.current=selectionKey;
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;searchRequest.current?.abort();};},[]);
 useEffect(()=>{searchRequest.current?.abort();setBusy(false);setResults([]);},[selectionKey,query]);

 const [addresses,setAddresses]=useState<Asset[]>([]);
 useEffect(()=>{if(!demo)void api<{items:Asset[]}>('assets').then(r=>setAddresses(r.items.filter(a=>a.kind==='address'))).catch(()=>{});},[demo]);
 function choose(point:Point,label?:string,index=latest.current.active){
  if(!pointSchema.safeParse(point).success){setError('Tanlangan nuqta xizmat hududidan tashqarida.');return;}
  const current=latest.current;
  if(current.mode==='guides'){
   if(current.editingGuide==null&&current.guides.length>=5){setError("Yo‘lni burish uchun 5 tagacha nuqta qo‘shish mumkin.");return;}
   const next=current.editingGuide==null
    ?insertRouteGuide(current.stops,current.guides,{point,segment:current.guideSegment})
    :current.guides.map((guide,i)=>i===current.editingGuide?{point,segment:current.guideSegment}:guide);
   const routePoints=routePointsFromStops(current.stops,next);
   if(routePoints.slice(1).some((candidate,i)=>distance(routePoints[i],candidate)<.05)){setError('Yo‘nalish nuqtasini qo‘shni nuqtadan kamida 50 metr uzoqroq belgilang.');return;}
   latest.current.guides=next;latest.current.editingGuide=null;current.onGuidesChange(next);setEditingGuide(null);setError('');return;
  }
  const next=current.stops.map((stop,i)=>i===index?{...stop,point,label:label||mapPointLabel(point),confirmed:true}:stop);
  latest.current.stops=next;current.onChange(next);setError('');
  setQuery(label||mapPointLabel(point));
  if(!label&&!demo){const selectedStop=next[index];void api<{items:Stop[]}>('geocode','GET',undefined,{q:point.join(',')}).then(r=>{
   if(!mounted.current||latest.current.stops[index]!==selectedStop||!r.items[0])return;
   const resolved=latest.current.stops.map((s,i)=>i===index?{...s,label:r.items[0].label}:s);latest.current.stops=resolved;latest.current.onChange(resolved);setQuery(r.items[0].label);
  }).catch(()=>{});}
 }
 function dragStop(index:number,point:Point){
  lastDrag.current=Date.now();
  if(!pointSchema.safeParse(point).success){setError('Nuqta xizmat hududidan tashqarida.');setRouteAttempt(value=>value+1);return;}
  latest.current.mode='stops';choose(point,undefined,index);setActive(index);
 }
 function dragGuide(index:number,point:Point){
  lastDrag.current=Date.now();
  if(!pointSchema.safeParse(point).success){setError('Nuqta xizmat hududidan tashqarida.');setRouteAttempt(value=>value+1);return;}
  const next=latest.current.guides.map((guide,i)=>i===index?{...guide,point}:guide);
  latest.current.guides=next;latest.current.onGuidesChange(next);
 }
 function selectRoute(route:RoadRoute){
  if(!currentResult||!currentResult.choices.includes(route))return;
  selectedRouteId.current=route.route_id;
  setRouteResult({...currentResult,selected:route});readyCallback.current?.(pointKey,route);
 }
 function focusStop(index:number){setMode('stops');setEditingGuide(null);setActive(index);setQuery(latest.current.stops[index].label);map.current?.update({location:{center:latest.current.stops[index].point,zoom:13,duration:350}});}
 function insertAfter(index:number){
  if(stops.length>=12)return;
  const before=stops[index],after=stops[index+1];if(!before||!after)return;
  const point=before.point;
  onChange([...stops.slice(0,index+1),{label:'',point,note:'',confirmed:false},...stops.slice(index+1)]);
  setMode('stops');setEditingGuide(null);setActive(index+1);map.current?.update({location:{center:point,zoom:10,duration:350}});
 }
 function move(index:number,delta:number){const next=[...stops];[next[index],next[index+delta]]=[next[index+delta],next[index]];onChange(next);setMode('stops');setEditingGuide(null);setActive(index+delta);}
 function remove(index:number){const next=stops.filter((_,i)=>i!==index);onChange(next);setMode('stops');setEditingGuide(null);setActive(Math.max(0,Math.min(index,next.length-1)));}
 function startGuideMode(segment=guideSegment){setGuideSegment(Math.max(0,Math.min(segment,stops.length-2)));setEditingGuide(null);setMode('guides');setResults([]);setError('');}
 function editGuide(index:number){const guide=guides[index];if(!guide)return;setGuideSegment(guide.segment);setEditingGuide(index);setMode('guides');setError('');map.current?.update({location:{center:guide.point,zoom:14,duration:350}});}
 function removeGuide(index:number){onGuidesChange(guides.filter((_,i)=>i!==index));if(editingGuide===index)setEditingGuide(null);}
 function moveGuide(index:number,delta:number){
  const same=guides.map((guide,i)=>guide.segment===guides[index]?.segment?i:-1).filter(i=>i>=0);
  const target=same[same.indexOf(index)+delta];if(target===undefined)return;
  const next=[...guides];[next[index],next[target]]=[next[target],next[index]];
  latest.current.guides=next;onGuidesChange(next);setEditingGuide(null);setError('');
 }
 function reorderGuides(){
  const next=reorderRouteGuides(stops,guides);latest.current.guides=next;
  onGuidesChange(next);setEditingGuide(null);setError('');fitted.current=false;
 }
 function segmentLabel(segment:number){return `${stops[segment]?.label||segment+1} → ${stops[segment+1]?.label||segment+2}`;}
 function calculate(){fitted.current=false;setRouteAttempt(value=>value+1);}

 useEffect(()=>{
  if(!mapOpen)return;
  let alive=true;const key=String(import.meta.env.VITE_YANDEX_MAPS_API_KEY||'').trim();
  setMapError('');
  if(!key){setMapError('Xarita xizmati sozlanmagan. Administratorga murojaat qiling.');return;}
  loadYandexMaps(key).then(ymaps=>{
   if(!alive||!root.current)return;sdk.current=ymaps;fitted.current=false;
   map.current=new ymaps.YMap(root.current,{location:{center:latest.current.stops[0].point,zoom:9}},[
    new ymaps.YMapDefaultSchemeLayer({}),new ymaps.YMapDefaultFeaturesLayer({}),
    new ymaps.YMapListener({layer:'any',onClick:(object:{type?:string}|undefined,event:{coordinates:Point})=>{
     if(object?.type==='marker'||Date.now()-lastDrag.current<300)return;
     choose(event.coordinates);
    }})
   ]);setReady(true);
  }).catch(e=>{if(alive)setMapError(e.message);});
  return()=>{alive=false;setReady(false);map.current?.destroy?.();map.current=null;sdk.current=null;};
 },[mapAttempt,mapOpen]);
 useEffect(()=>{
  let alive=true;const controller=new AbortController();
  setRouteResult(null);setRouting(true);setError('');readyCallback.current?.(null);
  const points=routePointsFromStops(stops,guides);
  if(stops.some(stop=>stop.confirmed===false)||points.slice(1).some((point,i)=>distance(points[i],point)<.05)){
   setRouting(false);setError('Yangi bekatni xaritadan yoki shahar ro‘yxatidan tanlang.');
   return;
  }
  const timer=setTimeout(()=>{
   const request=api<{routes:RoadRoute[]}>('routes','POST',{points},{},controller.signal).then(result=>result.routes);
   request.then(routes=>{
    if(!alive||currentKey.current!==pointKey||currentAttempt.current!==routeAttempt)return;
    const result=routes.find(route=>route.route_id&&route.route_id===selectedRouteId.current)||routes[0];
    if(!result)throw new Error('Marshrut topilmadi.');
    selectedRouteId.current=result.route_id;
    setRouteResult({key:pointKey,attempt:routeAttempt,choices:routes,selected:result});readyCallback.current?.(pointKey,result);
   }).catch(e=>{if(alive&&currentKey.current===pointKey&&currentAttempt.current===routeAttempt)setError(e instanceof Error?e.message:'Marshrut topilmadi. Qayta urinib ko‘ring.');})
   .finally(()=>{if(alive&&currentKey.current===pointKey&&currentAttempt.current===routeAttempt)setRouting(false);});
  },350);
  return()=>{alive=false;clearTimeout(timer);controller.abort();};
 },[pointKey,routeAttempt,stops.map(s=>s.confirmed!==false).join()]);
 useEffect(()=>{if(active>=stops.length)setActive(Math.max(0,stops.length-1));if(guideSegment>=stops.length-1)setGuideSegment(Math.max(0,stops.length-2));},[stops.length]);
 useLayoutEffect(()=>{
  if(!ready||!map.current||!sdk.current)return;
  const instance=map.current,ymaps=sdk.current,entities:any[]=[];
  if(preview){
   const line=new ymaps.YMapFeature({
    id:'route-editor-road',
    geometry:{type:'LineString',coordinates:preview.route},
    style:{stroke:[{color:'#0967d8',width:7,opacity:1}],simplificationRate:0}
   });
   instance.addChild(line);entities.push(line);
   if(!fitted.current){instance.update({location:{bounds:routeBounds(preview.route),duration:450}});fitted.current=true;}
  }
  stops.forEach((stop,index)=>{
   const button=document.createElement('button');button.type='button';button.className='route-stop-marker'+(mode==='stops'&&index===active?' selected':'');
   button.textContent=index===0?'A':index===stops.length-1?'B':String(index);
   button.dataset.endpoint=index===0?'start':index===stops.length-1?'finish':'via';
   button.setAttribute('aria-label',button.textContent+' nuqta. Sudrab ko‘chirish mumkin.');
   button.onclick=event=>{event.stopPropagation();if(Date.now()-lastDrag.current>300)focusStop(index);};
   const marker=new ymaps.YMapMarker({coordinates:stop.point,draggable:true,onDragEnd:(point:Point)=>dragStop(index,point),zIndex:mode==='stops'&&index===active?2300:1900},markerContent(button));instance.addChild(marker);entities.push(marker);
  });
  guides.forEach((guide,index)=>{
   const button=document.createElement('button');button.type='button';button.className='route-guide-marker'+(mode==='guides'&&index===editingGuide?' selected':'');
   button.textContent=String(index+1);button.setAttribute('aria-label',String(index+1)+'-yo‘nalish nuqtasini tahrirlash');button.onclick=event=>{event.stopPropagation();if(Date.now()-lastDrag.current>300)editGuide(index);};
   const marker=new ymaps.YMapMarker({coordinates:guide.point,draggable:true,onDragEnd:(point:Point)=>dragGuide(index,point),zIndex:mode==='guides'&&index===editingGuide?2250:1850},markerContent(button));instance.addChild(marker);entities.push(marker);
  });
  return()=>{if(map.current===instance)entities.forEach(entity=>instance.removeChild(entity));};
 },[pointKey,active,editingGuide,mode,ready,preview,routeAttempt]);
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

 // The compact editor stays readable on a phone. The map is intentionally
 // mounted only in its own full-screen picker, so the keyboard cannot cover it.
 if(true)return <section className="route-editor simple-route-editor">
  <div className="route-editor-intro"><Route/><div><strong>Yo'nalish</strong><p>Qayerdan va qayerga borishini yozing. Aniq joyni xarita orqali alohida oynada belgilang.</p></div></div>
  <div className="route-stop-list">{stops.map((stop,index)=><Fragment key={index}>
   <div className={index===active?'route-stop active':'route-stop'}>
    <span className="route-stop-number">{index===0?'A':index===stops.length-1?'B':index}</span>
    <div className="route-stop-copy">
     <label className="route-stop-caption" htmlFor={'route-stop-'+index}>{index===0?'Qayerdan?':index===stops.length-1?'Qayerga?':'Oraliq manzil'}<span>{index===0?'Yuk olinadigan joy':index===stops.length-1?'Yuk yetkaziladigan joy':String(index+1)+'-bekat'}</span></label>
     <input id={'route-stop-'+index} required minLength={2} maxLength={100} value={stop.label} placeholder={index===0?'Masalan, Toshkent':'Masalan, Moskva'} onFocus={()=>{setActive(index);setQuery(stop.label);}} onChange={e=>{setActive(index);setQuery(e.target.value);onChange(stops.map((s,i)=>i===index?{...s,label:e.target.value,confirmed:false}:s));}}/>
     <div className="route-stop-tools"><button type="button" className="secondary small" onClick={()=>{focusStop(index);setMapOpen(true);}}><MapPin size={15}/> Xaritadan belgilash</button><select aria-label={String(index+1)+'-bekat shahri'} value="" onChange={e=>{if(e.target.value)choose(cities[e.target.value],e.target.value,index);}}><option value="">Tezkor shahar tanlash</option>{Object.keys(cities).map(city=><option key={city}>{city}</option>)}</select></div>
    </div>
    {stops.length>2&&<div className="route-stop-actions"><button type="button" disabled={index===0} onClick={()=>move(index,-1)} aria-label="Yuqoriga"><ArrowUp/></button><button type="button" disabled={index===stops.length-1} onClick={()=>move(index,1)} aria-label="Pastga"><ArrowDown/></button><button type="button" className="danger" onClick={()=>remove(index)} aria-label="Olib tashlash"><Trash2/></button></div>}
   </div>
   {index<stops.length-1&&<button type="button" className="route-insert" disabled={stops.length>=12} onClick={()=>insertAfter(index)}><Plus/> Yana bir yuk olish yoki tushirish joyi</button>}
  </Fragment>)}</div>
  <button type="button" className="primary full route-open-map" onClick={()=>{setMode('stops');setEditingGuide(null);setMapOpen(true);}}><MapPin/> Barcha nuqtalarni xaritada belgilash</button>
  <details className="listing-options"><summary><Waypoints size={16}/> Qo'shimcha: marshrutni boshqa yo'ldan o'tkazish</summary><p className="fine">Faqat yo'lni aniq o'zgartirish kerak bo'lsa foydalaning.</p><button type="button" className="secondary small" onClick={()=>{startGuideMode();setMapOpen(true);}}><Waypoints/> Yo‘lni o‘zgartirish</button></details>
  {choices.length>1&&<div className="route-choices" aria-label="Marshrut variantlari">{choices.map((route,index)=><button type="button" key={route.route_id||index} className={preview===route?'active':''} onClick={()=>selectRoute(route)}><Route size={18}/><span><strong>{index+1}-yo‘l — {route.distance_km} km</strong><small>Avtomobil yo‘li</small></span>{preview===route&&<Check size={18}/>}</button>)}</div>}
  <div className={preview?'route-result ready':'route-result'} role="status"><Route/><div><strong>{routing?"Yo'l hisoblanmoqda…":preview?String(preview.distance_km)+' km — avtomobil yo‘li':'Nuqtalarni tasdiqlang'}</strong><small>{preview?'Marshrut avtomatik chizildi.':"A va B manzillarini xaritada yoki ro'yxatdan tasdiqlang."}</small></div>{!routing&&<button type="button" className="secondary small" onClick={calculate}>Qayta hisoblash</button>}</div>
  {error&&!mapOpen&&<div className="form-error" role="alert">{error}</div>}
  {mapOpen&&<div className="route-map-modal" role="dialog" aria-modal="true" aria-label="Yo'nalish nuqtalarini xaritada belgilash">
   <div className="route-map-modal-head"><div><strong>{mode==='stops'?'Nuqtalarni belgilang':"Yo'lni o'zgartiring"}</strong><small>{mode==='stops'?'A, B yoki oraliq nuqtani tanlab xaritaga bosing.':"Kerakli yo'l ustiga qo'shimcha nuqta qo'ying."}</small></div><button type="button" className="icon-button" onClick={()=>setMapOpen(false)} aria-label="Xaritani yopish"><X/></button></div>
   <div className="route-map-modal-toolbar">
    {mode==='guides'&&guides.length>0&&<div className="route-guide-list">{guides.map((guide,index)=><div className={index===editingGuide?'route-guide-item active':'route-guide-item'} key={`${guide.segment}-${index}`}><button type="button" onClick={()=>editGuide(index)}><i>{index+1}</i><span><strong>Yo'nalish nuqtasi {index+1}</strong><small>{segmentLabel(guide.segment)}</small></span></button><div className="route-stop-actions"><button type="button" disabled={!guides.slice(0,index).some(item=>item.segment===guide.segment)} aria-label={`${index+1}-nuqtani oldinga olish`} onClick={()=>moveGuide(index,-1)}><ArrowUp size={16}/></button><button type="button" disabled={!guides.slice(index+1).some(item=>item.segment===guide.segment)} aria-label={`${index+1}-nuqtani keyinga surish`} onClick={()=>moveGuide(index,1)}><ArrowDown size={16}/></button></div><button type="button" className="danger" onClick={()=>removeGuide(index)}><Trash2/></button></div>)}</div>}
    {mode==='stops'?<div className="route-map-point-tabs">{stops.map((stop,index)=><button type="button" key={index} className={index===active?'active':''} onClick={()=>focusStop(index)}><i>{index===0?'A':index===stops.length-1?'B':index}</i><span>{index===0?'Qayerdan':index===stops.length-1?'Qayerga':'Bekat'}<small>{stop.label||'Tanlanmagan'}</small></span></button>)}</div>:<div className="route-guide-panel"><label className="field"><span>Yo'l qismi</span><select value={guideSegment} onChange={e=>{setGuideSegment(Number(e.target.value));setEditingGuide(null);}}>{stops.slice(0,-1).map((_,index)=><option key={index} value={index}>{segmentLabel(index)}</option>)}</select></label>{guides.length>0&&<button type="button" className="secondary small" onClick={reorderGuides}>Nuqtalarni tartiblash</button>}</div>}
    <div className="route-search"><label><Search/><input aria-label="Manzil qidirish" placeholder="Shahar, ko'cha yoki ombor" value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();if(query.trim().length>=2)void search();}}}/></label><button type="button" className="secondary" disabled={busy||query.trim().length<2} onClick={()=>void search()}>{busy?'Qidirilmoqda…':'Qidirish'}</button><button type="button" className="secondary" onClick={locate}><LocateFixed/> Mening joyim</button></div>
    {results.length>0&&<div className="address-results">{results.map((result,index)=><button type="button" className="address-result" key={index} onClick={()=>{choose(result.point,result.label);setResults([]);map.current?.update({location:{center:result.point,zoom:15,duration:350}});}}><MapPin/>{result.label}</button>)}</div>}
   </div>
   <div className={`route-picker-wrap route-map-modal-canvas ${mode==='guides'?'guide-mode':''}`}><div className="route-picker-map" ref={root}/>{ready&&<div className="route-map-controls"><button type="button" aria-label="Yaqinlashtirish" onClick={()=>zoom(1)}><Plus/></button><button type="button" aria-label="Uzoqlashtirish" onClick={()=>zoom(-1)}><Minus/></button><button type="button" aria-label="Barcha nuqtalar" onClick={()=>map.current?.update({location:{bounds:routeBounds(routePointsFromStops(stops,guides)),duration:350}})}><Maximize2/></button></div>}{!ready&&<div className="route-map-state">{mapError||'Xarita yuklanmoqda…'}{mapError&&<button type="button" className="secondary" onClick={()=>setMapAttempt(value=>value+1)}>Qayta yuklash</button>}</div>}</div>
   <div className="route-map-modal-foot">{error&&<div className="form-error" role="alert">{error}</div>}<button type="button" className="primary full" disabled={stops.some(stop=>stop.confirmed===false)} onClick={()=>setMapOpen(false)}><Check/> Nuqtalarni tasdiqlash</button></div>
  </div>}
 </section>;

 return <section className="route-editor">
  <div className="route-editor-intro"><Route/><div><strong>Avtomobil marshruti</strong><p>A — jo‘nash, B — manzil. Nuqtalarni xaritada belgilang yoki sudrab ko‘chiring. Tanlangan yo‘l ko‘k rangda ko‘rinadi.</p></div></div>
  <div className="route-edit-switch"><button type="button" className={mode==='stops'?'active':''} onClick={()=>{setMode('stops');setEditingGuide(null);}}><MapPin/> Bekatlar</button><button type="button" className={mode==='guides'?'active':''} onClick={()=>startGuideMode()}><Waypoints/> Yo‘lni o‘zgartirish</button></div>
  {mode==='stops'?<>
   <div className="route-stop-list">{stops.map((stop,index)=><Fragment key={index}>
    <div className={index===active?'route-stop active':'route-stop'}>
     <button type="button" className="route-stop-number" onClick={()=>focusStop(index)} aria-label={String(index+1)+'-bekatni xaritada ko‘rsatish'}>{index===0?'A':index===stops.length-1?'B':index}</button>
     <div className="route-stop-copy"><label className="route-stop-caption" htmlFor={'route-stop-'+index}>{index===0?'Qayerdan':index===stops.length-1?'Qayerga':'Oraliq bekat'}<span>{index===0?'Yuk olish':index===stops.length-1?'Yetkazish':String(index+1)+'-bekat'}</span></label><input id={'route-stop-'+index} aria-label={'Bekat '+String(index+1)+' manzili'} required minLength={2} maxLength={100} value={stop.label} onFocus={()=>focusStop(index)} placeholder="Manzilni qidiring yoki xaritada belgilang" onChange={e=>{setQuery(e.target.value);onChange(stops.map((s,i)=>i===index?{...s,label:e.target.value,confirmed:false}:s));}} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void search();}}}/><div className="route-stop-tools"><button type="button" disabled={busy||stop.label.length<2} onClick={()=>{focusStop(index);void search();}}>Manzilni qidirish</button><select aria-label={String(index+1)+'-bekat shahri'} value="" onFocus={()=>focusStop(index)} onChange={e=>{if(e.target.value){choose(cities[e.target.value],e.target.value,index);map.current?.update({location:{center:cities[e.target.value],zoom:12,duration:350}});}}}><option value="">Shaharni tanlash</option>{Object.keys(cities).map(city=><option key={city}>{city}</option>)}</select><button type="button" onClick={()=>focusStop(index)}><MapPin size={15}/> Xaritada</button></div></div>
     <div className="route-stop-actions"><button type="button" disabled={index===0} onClick={()=>move(index,-1)} aria-label="Bekatni yuqoriga"><ArrowUp/></button><button type="button" disabled={index===stops.length-1} onClick={()=>move(index,1)} aria-label="Bekatni pastga"><ArrowDown/></button>{stops.length>2&&<button type="button" className="danger" onClick={()=>remove(index)} aria-label="Bekatni olib tashlash"><Trash2/></button>}</div>
    </div>
    {index<stops.length-1&&<button type="button" className="route-insert" disabled={stops.length>=12} onClick={()=>insertAfter(index)}><Plus/> Oraliq bekat qo‘shish</button>}
   </Fragment>)}</div>
   <p className="route-help"><MapPin/> Tanlangan bekatni xaritada belgilang yoki qidiruv natijasini tanlang. Keyingi bekat uchun uning A/B tugmasini bosing.</p>
  </>:<div className="route-guide-panel">
   <div className="route-guide-head"><div><strong>Marshrutni kerakli yo‘ldan o‘tkazing</strong><p>Qaysi ikki bekat oralig‘ini o‘zgartirishni tanlang, so‘ng xaritada mashina o‘tishi kerak bo‘lgan yo‘l ustiga bosing.</p></div><button type="button" className="secondary small" onClick={()=>{setMode('stops');setEditingGuide(null);}}><Check/> Tayyor</button></div>
   <label className="field"><span>O‘zgartiriladigan yo‘l qismi</span><select value={guideSegment} onChange={e=>{setGuideSegment(Number(e.target.value));setEditingGuide(null);}}>{stops.slice(0,-1).map((_,index)=><option key={index} value={index}>{segmentLabel(index)}</option>)}</select></label>
   <div className="route-guide-tip"><Waypoints/><span>{editingGuide==null?'Kerakli yo‘l ustiga bosing. Yangi nuqta yo‘nalishdagi mos oraliqqa qo‘shiladi; raqamlar yurish ketma-ketligini bildiradi.':'Tanlangan nuqtaning yangi joyini xaritada bosing. Uning ketma-ketlikdagi o‘rni saqlanadi.'}</span></div>
   {guides.length>1&&<button type="button" className="secondary small" onClick={reorderGuides}><Waypoints size={16}/> Nuqtalarni tartiblash</button>}
   {guides.length>0&&<div className="route-guide-list">{guides.map((guide,index)=><div className={index===editingGuide?'route-guide-item active':'route-guide-item'} key={`${guide.segment}-${index}`}><button type="button" onClick={()=>editGuide(index)}><i>{index+1}</i><span><strong>Yo‘nalish nuqtasi {index+1}</strong><small>{segmentLabel(guide.segment)}</small></span></button><div className="route-stop-actions"><button type="button" disabled={!guides.slice(0,index).some(item=>item.segment===guide.segment)} aria-label={`${index+1}-nuqtani oldinga olish`} onClick={()=>moveGuide(index,-1)}><ArrowUp size={16}/></button><button type="button" disabled={!guides.slice(index+1).some(item=>item.segment===guide.segment)} aria-label={`${index+1}-nuqtani keyinga surish`} onClick={()=>moveGuide(index,1)}><ArrowDown size={16}/></button></div><button type="button" className="danger" aria-label="Yo‘nalish nuqtasini o‘chirish" onClick={()=>removeGuide(index)}><Trash2/></button></div>)}</div>}
  </div>}
  <div className="route-search">{mode==='guides'&&<label><Search/><input aria-label="Manzil qidirish" placeholder={mode==='guides'?'Yo‘l yoki joyni qidirish':'Shahar, ko‘cha yoki ombor'} value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();if(query.trim().length>=2)void search();}}}/></label>}{mode==='guides'&&<button type="button" className="secondary" disabled={busy||query.trim().length<2} onClick={()=>void search()}>{busy?'Qidirilmoqda':'Qidirish'}</button>}<button type="button" className="secondary" onClick={locate}><LocateFixed/> Mening joyim</button></div>
  {results.length>0&&<div className="address-results">{results.map((result,index)=><button type="button" className="address-result" key={index} onClick={()=>{choose(result.point,result.label);setResults([]);map.current?.update({location:{center:result.point,zoom:15,duration:350}});}}><MapPin/>{result.label}</button>)}</div>}
  <div className={`route-picker-wrap ${mode==='guides'?'guide-mode':''}`}><div className="route-picker-map" ref={root} aria-label="Bekat va yo‘nalishlarni tanlash xaritasi"/>
   {ready&&<div className="route-map-controls"><button type="button" aria-label="Yaqinlashtirish" onClick={()=>zoom(1)}><Plus/></button><button type="button" aria-label="Uzoqlashtirish" onClick={()=>zoom(-1)}><Minus/></button><button type="button" aria-label="Barcha bekatlarni ko‘rsatish" onClick={()=>map.current?.update({location:{bounds:routeBounds(routePointsFromStops(stops,guides)),duration:350}})}><Maximize2/></button></div>}
   {!ready&&<div className="route-map-state" role="status">{mapError||"Xarita yuklanmoqda…"}{mapError&&<button type="button" className="secondary" onClick={()=>setMapAttempt(value=>value+1)}>Xaritani qayta yuklash</button>}</div>}{mode==='guides'&&<div className="route-map-instruction"><Waypoints/> Kerakli yo‘l ustiga bosing</div>}</div>
  {mode==='stops'&&<label className="field"><span>Darvoza va mo‘ljal · faqat kelishuvdagi hamkorga</span><input maxLength={300} placeholder="Masalan, 2-darvoza, ombor yonida" value={stops[active]?.note||''} onChange={e=>onChange(stops.map((s,i)=>i===active?{...s,note:e.target.value}:s))}/></label>}
  {mode==='stops'&&<><div className="form-grid"><label className="field"><span>Qabul qiluvchi / ombor mas’uli (maxfiy)</span><input maxLength={80} value={stops[active]?.receiver||''} onChange={e=>onChange(stops.map((s,i)=>i===active?{...s,receiver:e.target.value}:s))}/></label><label className="field"><span>Mas’ul telefoni (maxfiy)</span><input type="tel" maxLength={30} value={stops[active]?.receiver_phone||''} onChange={e=>onChange(stops.map((s,i)=>i===active?{...s,receiver_phone:e.target.value}:s))}/></label><label className="field"><span>Ombor ish vaqti (maxfiy)</span><input maxLength={100} value={stops[active]?.hours||''} onChange={e=>onChange(stops.map((s,i)=>i===active?{...s,hours:e.target.value}:s))}/></label></div><div className="dispatch-actions"><select aria-label="Saqlangan omborni tanlash" value="" onChange={e=>{const a=addresses.find(a=>a.id===e.target.value);if(a?.kind==='address'){onChange(stops.map((s,i)=>i===active?{...a.data.stop,confirmed:true}:s));setQuery(a.data.stop.label);}}}><option value="">Saqlangan omborlar</option>{addresses.map(a=><option key={a.id} value={a.id}>{a.data.title}</option>)}</select><button type="button" className="secondary small" disabled={demo||stops[active]?.confirmed===false} onClick={()=>{const stop=stops[active];void api('assets','POST',{id:crypto.randomUUID(),kind:'address',data:{title:stop.label,stop,contact:[stop.receiver,stop.receiver_phone].filter(Boolean).join(' · '),hours:stop.hours||''}}).then(()=>{setError('');return api<{items:Asset[]}>('assets');}).then(r=>setAddresses(r.items.filter(a=>a.kind==='address'))).catch(e=>setError(e.message));}}>Omborni saqlash</button></div></>}
  {choices.length>0&&<div className="route-choices" aria-label="Marshrut variantlari">{choices.map((route,index)=><button type="button" key={route.route_id||index} className={preview===route?'active':''} aria-pressed={preview===route} onClick={()=>selectRoute(route)}><Route size={18}/><span><strong>{index+1}-yo‘l · {route.distance_km} km</strong><small>{route.duration_seconds?Math.ceil(route.duration_seconds/60)+' daqiqa · taxminiy':'Avtomobil yo‘li'}</small></span>{preview===route&&<Check size={18}/>}</button>)}</div>}
  <div className={preview?'route-result ready':'route-result'} role="status"><Route/><div><strong>{routing?'Yo‘l bo‘ylab marshrut hisoblanmoqda…':preview?String(preview.distance_km)+' km · avtomobil yo‘li':'Marshrut hisoblanmadi'}</strong><small>{preview?'Yuk mashinasi balandligi, og‘irligi va yo‘l cheklovlarini safar oldidan tekshiring.':routing?'Nuqtalarni o‘zgartirsangiz, marshrut yangilanadi.':'Nuqtalarni avtomobil yo‘liga yaqinroq belgilang va qayta urinib ko‘ring.'}</small></div><button type="button" className="secondary small" disabled={routing} onClick={calculate}>Qayta hisoblash</button></div>
  {error&&<div className="form-error" role="alert">{error}</div>}
 </section>;
}
