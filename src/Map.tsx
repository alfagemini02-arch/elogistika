import { useEffect, useMemo, useRef, useState } from 'react';
import { LocateFixed, Minus, Plus, Layers, MapPin, Truck, Package, X, Bookmark, ArrowUpRight, Weight, CalendarDays, Maximize2, ShieldCheck } from 'lucide-react';
import { bodies, prettyDate, type Listing, type Point } from './domain';
import { listingPriceLabel } from './listingText';

import { loadYandexMaps, routeBounds, type YandexApi, type YEntity, type YMapInstance } from './yandex';
import { buildRoadRoute, roadWaypoints } from './yandexRoute';
import { listingStops } from './domain';
export { loadYandexMaps, type YandexApi } from './yandex';

type BorderGeometry={type:'Polygon';coordinates:Point[][]}|{type:'MultiPolygon';coordinates:Point[][][]};
type BorderCollection={features?:{geometry?:BorderGeometry}[]};

type MapCluster={position:Point;count:number;ids:string[];besideSelected:boolean;kind:'cargo'|'truck'|'mixed'};
const DETAIL_ZOOM=10,MAX_ZOOM=18;
const validPoint=(point:unknown):point is Point=>Array.isArray(point)&&point.length===2&&point.every(Number.isFinite);
const markerPosition=(item:Listing)=>item.kind==='truck'&&validPoint(item.position)?item.position:item.pickup;

function markerCaption(item:Listing){return `${item.kind==='truck'?'Mashina':'Yuk'}: ${item.origin} → ${item.destination}. ${item.title}. ${item.kind==='truck'?item.free_weight:item.weight} t. ${listingPriceLabel(item)}`;}
function paintMarker(button:HTMLButtonElement,item:Listing){
 button.title=markerCaption(item);button.setAttribute('aria-label',button.title);button.replaceChildren();
 button.classList.toggle('live-truck',item.kind==='truck'&&Boolean(item.gps_at));
 button.style.setProperty('--truck-heading',`${Number(item.heading||0)}deg`);
 const head=document.createElement('span');head.className='map-pin-head';
 const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
 for(const [key,value] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'1.8','aria-hidden':'true'}))icon.setAttribute(key,value);
 const path=document.createElementNS('http://www.w3.org/2000/svg','path');
 path.setAttribute('d',item.kind==='truck'?'M3 5h11v12H3z M14 9h4l3 4v4h-7 M5 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M15 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0':'m12 3 9 5-9 5-9-5 9-5z M3 8v9l9 5 9-5V8 M12 13v9 M7 5l10 5');
 icon.appendChild(path);head.appendChild(icon);
 button.append(head);
}

export function groupMarkers(items:Listing[],selectedId:string|undefined,zoom:number){
 const clusters=new Map<string,MapCluster>();
 const scale=256*2**zoom,radius=zoom<DETAIL_ZOOM?72:56,individual:Listing[]=[];
 type Group={x:number;y:number;members:Listing[]};
 const cells=new Map<string,Group[]>(),groups:Group[]=[];
 // Screen-space distance keeps neighbouring points together across grid edges.
 // Stable ordering prevents server result order from shuffling the clusters.
 for(const item of [...items].sort((a,b)=>a.id.localeCompare(b.id))){
  if(!validPoint(markerPosition(item)))continue;
  const [lng,lat]=markerPosition(item);
  const sine=Math.sin(Math.max(-85,Math.min(85,lat))*Math.PI/180);
  const x=(lng+180)/360*scale,y=(.5-Math.log((1+sine)/(1-sine))/(4*Math.PI))*scale;
  const cx=Math.floor(x/radius),cy=Math.floor(y/radius);
  let nearest:Group|undefined,best=radius*radius;
  for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
   for(const candidate of cells.get(`${cx+dx}:${cy+dy}`)||[]){
    const distance=(candidate.x-x)**2+(candidate.y-y)**2;
    if(distance<=best){nearest=candidate;best=distance;}
   }
  }
  if(nearest)nearest.members.push(item);
  else{const group={x,y,members:[item]},cell=`${cx}:${cy}`;groups.push(group);const bucket=cells.get(cell);if(bucket)bucket.push(group);else cells.set(cell,[group]);}
 }
 for(const {members} of groups){
  const selected=members.find(item=>item.id===selectedId);
  if(selected)individual.push(selected);
  const others=members.filter(item=>item.id!==selectedId);
  if(!others.length)continue;
  if(others.length===1&&!selected&&zoom>=DETAIL_ZOOM){individual.push(others[0]);continue;}
  const center:Point=[0,0];
  for(const member of others){const [lng,lat]=markerPosition(member);center[0]+=lng;center[1]+=lat;}
  clusters.set(members[0].id,{position:[center[0]/others.length,center[1]/others.length],count:others.length,ids:others.map(item=>item.id),besideSelected:!!selected,kind:others.every(item=>item.kind===others[0].kind)?others[0].kind:'mixed'});
 }
 return {individual,clusters};
}

export function clusterExpansionZoom(items:Listing[],zoom:number){
 if(items.length===1)return Math.min(MAX_ZOOM,Math.max(DETAIL_ZOOM,Math.floor(zoom)+1));
 for(let next=Math.floor(zoom)+1;next<=MAX_ZOOM;next++){
  const group=groupMarkers(items,undefined,next);
  if(group.individual.length+group.clusters.size>1)return next;
 }
 return MAX_ZOOM;
}

function paintCluster(button:HTMLButtonElement,cluster:MapCluster,zoom:number){
 const action=zoom>=MAX_ZOOM?'E’lonlarni ko‘rish':cluster.count===1&&zoom>=DETAIL_ZOOM?'E’lonni ochish':'Yaqinlashtirish';
 button.className=`map-marker-cluster ${cluster.kind}`;
 button.dataset.size=cluster.count>=100?'large':cluster.count>=10?'medium':'small';
 button.textContent=String(cluster.count);
 button.title=`${cluster.count} ta e’lon. ${action}`;button.setAttribute('aria-label',button.title);
 button.style.top=cluster.besideSelected?'28px':'0';
}

let borderLoader:Promise<Point[][][]>|null=null;

function loadUzbekistanBorder(){
 if(borderLoader)return borderLoader;
 borderLoader=fetch('/uzbekistan-border.geojson?v=20261128',{cache:'force-cache'}).then(async response=>{
  if(!response.ok)throw new Error(`Chegara GeoJSON yuklanmadi: HTTP ${response.status}`);
  const data=await response.json() as BorderCollection,polygons:Point[][][]=[];
  for(const feature of data.features||[]){const geometry=feature.geometry;if(!geometry)continue;if(geometry.type==='Polygon')polygons.push(geometry.coordinates);else polygons.push(...geometry.coordinates);}
  const valid=polygons.map(polygon=>polygon.map(ring=>ring.filter(point=>Array.isArray(point)&&point.length===2&&Number.isFinite(point[0])&&Number.isFinite(point[1]))).filter(ring=>ring.length>=4)).filter(polygon=>polygon.length>0);
  if(!valid.length)throw new Error('O‘zbekiston chegarasi GeoJSON ichida topilmadi.');
  return valid;
 }).catch(error=>{borderLoader=null;throw error;});
 return borderLoader;
}


type MapProps={items:Listing[];selected:Listing|null;onSelect:(item:Listing)=>void;dark:boolean;feedKey?:string;ownerId?:string;showCard?:boolean;saved?:boolean;onSave?:()=>void;onOpenDetails?:()=>void;onDismiss?:()=>void;detailError?:string;onRetryDetails?:()=>void};
export default function LogisticsMap({items,selected,onSelect,dark,feedKey='',ownerId,showCard=true,saved=false,onSave,onOpenDetails,onDismiss,detailError,onRetryDetails}:MapProps){
 const root=useRef<HTMLDivElement>(null),map=useRef<YMapInstance|null>(null),api=useRef<YandexApi|null>(null);
 const markers=useRef(new Map<string,{entity:YEntity;button:HTMLButtonElement;item:Listing;position:Point;active:boolean}>());
 const clusterMarkers=useRef(new Map<string,{entity:YEntity;button:HTMLButtonElement;cluster:MapCluster}>());
 const [zoomBand,setZoomBand]=useState(6),zoomBandRef=useRef(6);
 const validItems=useMemo(()=>items.filter(item=>validPoint(markerPosition(item))),[items]);
 const grouped=useMemo(()=>groupMarkers(validItems,selected?.id,zoomBand),[validItems,selected?.id,zoomBand]);
 const [clusterIds,setClusterIds]=useState<string[]>([]);
 const clusterItems=useMemo(()=>validItems.filter(item=>clusterIds.includes(item.id)),[validItems,clusterIds]);
 const autoFitKey=useRef<string|null>(null);
 const route=useRef<YEntity|null>(null),scheme=useRef<YEntity|null>(null),latest=useRef({onSelect,dark,items:validItems});latest.current={onSelect,dark,items:validItems};
 const [ready,setReady]=useState(false),[message,setMessage]=useState(''),[mapAttempt,retryMap]=useState(0),[routeAttempt,retryRoute]=useState(0),[routeFailed,setRouteFailed]=useState(false);

 useEffect(()=>{
  const key=String(import.meta.env.VITE_YANDEX_MAPS_API_KEY||'').trim();
  if(!key){setMessage('Yandex Maps API kaliti kiritilmagan. Vercel’da VITE_YANDEX_MAPS_API_KEY ni sozlang.');return;}
  if(!root.current)return;
  let active=true;
  loadYandexMaps(key).then(ymaps=>{
   if(!active||!root.current)return;
   api.current=ymaps;
   scheme.current=new ymaps.YMapDefaultSchemeLayer({theme:latest.current.dark?'dark':'light'});
   const instance=new ymaps.YMap(root.current,{location:{center:[66.8,40.7],zoom:6.2},zoomRange:{min:4,max:18},worldOptions:{cycledX:false,cycledY:false}},[
    scheme.current,new ymaps.YMapDefaultFeaturesLayer({}),
    new ymaps.YMapListener({onUpdate:({location,mapInAction}:{location:{zoom:number};mapInAction:boolean})=>{
     const band=Math.floor(location.zoom);
     if(active&&!mapInAction&&Number.isFinite(band)&&zoomBandRef.current!==band){
      zoomBandRef.current=band;setZoomBand(band);
     }
    }})
   ]);
   map.current=instance;setReady(true);setMessage('');
   void loadUzbekistanBorder().then(polygons=>{if(!active)return;polygons.forEach((coordinates,index)=>instance.addChild(new ymaps.YMapFeature({id:`uzbekistan-border-${index}`,geometry:{type:'Polygon',coordinates},style:{fill:'rgba(8,127,81,.08)',stroke:[{color:'rgba(255,255,255,.78)',width:6},{color:'#087f84',width:2.5}]}})));}).catch(error=>{if(active)setMessage((error as Error).message);});
  }).catch(error=>{if(active)setMessage((error as Error).message);});
  return()=>{active=false;setReady(false);markers.current.clear();clusterMarkers.current.clear();route.current=null;scheme.current=null;map.current?.destroy?.();map.current=null;api.current=null;if(root.current)root.current.replaceChildren();};
 },[mapAttempt]);

 useEffect(()=>{setClusterIds([]);},[selected?.id,feedKey,zoomBand]);
 useEffect(()=>{
  if(!ready||!map.current||!root.current)return;
  const updateMargins=()=>{
   const width=root.current?.clientWidth||window.innerWidth,height=root.current?.clientHeight||window.innerHeight;
   const card=!!selected||clusterItems.length>0;
   const margin=width<760?[card?24:190,55,card?Math.min(310,height*.48):45,24]
    :width<1150?[40,75,card?Math.min(300,height*.45):50,Math.min(370,width*.4)]
    :[45,card?400:90,65,370];
   map.current?.update({margin});
  };
  updateMargins();window.addEventListener('resize',updateMargins);
  return()=>window.removeEventListener('resize',updateMargins);
 },[ready,selected?.id,clusterItems.length]);
 const fitAll=()=>{const points=validItems.map(markerPosition);if(points.length)map.current?.update({location:{bounds:routeBounds(points),duration:350}});};
 useEffect(()=>{
  if(!ready||selected||!validItems.length||autoFitKey.current===feedKey)return;
  autoFitKey.current=feedKey;fitAll();
 },[ready,selected?.id,validItems,feedKey]);

 useEffect(()=>{
  if(!ready||!map.current||!api.current)return;
  const instance=map.current,ymaps=api.current;
  const ids=new Set(grouped.individual.map(item=>item.id));
  for(const [id,marker] of markers.current){
   if(!ids.has(id)){instance.removeChild(marker.entity);markers.current.delete(id);}
  }
  for(const item of grouped.individual){
   const position=markerPosition(item);
   const active=selected?.id===item.id;
   const caption=markerCaption(item);
   const previous=markers.current.get(item.id);
   if(previous){
    if(previous.button.title!==caption)paintMarker(previous.button,item);
    if(previous.active!==active){previous.button.classList.toggle('active',active);previous.button.setAttribute('aria-pressed',String(active));previous.active=active;previous.entity.update?.({zIndex:active?2200:1800});}
    if(previous.position[0]!==position[0]||previous.position[1]!==position[1]){previous.entity.update?.({coordinates:position});previous.position=position;}
    previous.item=item;continue;
   }
   const button=document.createElement('button');button.type='button';button.className=`map-listing-pin ${item.kind}${item.gps_at?' live-truck':''}${active?' active':''}`;
   button.setAttribute('aria-pressed',String(active));
   paintMarker(button,item);
   button.addEventListener('click',event=>{event.stopPropagation();const entry=markers.current.get(item.id);if(entry)latest.current.onSelect(entry.item);});
   // Give the SDK a real-sized DOM element, not a zero-sized absolute wrapper.
   button.style.position='relative';button.style.transform='translate(-50%, calc(-100% - 8px))';
   const marker=new ymaps.YMapMarker({coordinates:position,zIndex:active?2200:1800,hideOutsideViewport:false},button);
   instance.addChild(marker);markers.current.set(item.id,{entity:marker,button,item,position,active});
  }
  for(const [id,entry] of clusterMarkers.current){
   if(!grouped.clusters.has(id)){instance.removeChild(entry.entity);clusterMarkers.current.delete(id);}
  }
  for(const [id,cluster] of grouped.clusters){
   const previous=clusterMarkers.current.get(id);
   if(previous){
    paintCluster(previous.button,cluster,zoomBand);
    if(previous.cluster.position.some((coordinate,index)=>coordinate!==cluster.position[index]))previous.entity.update?.({coordinates:cluster.position});
    previous.cluster=cluster;continue;
   }
   const button=document.createElement('button');
   button.type='button';paintCluster(button,cluster,zoomBand);
   button.onclick=event=>{
    event.stopPropagation();
    const entry=clusterMarkers.current.get(id);
    if(!entry)return;
    const memberIds=new Set(entry.cluster.ids),members=latest.current.items.filter(item=>memberIds.has(item.id));
    if(!members.length)return;
    if(members.length===1&&instance.zoom>=DETAIL_ZOOM){setClusterIds([]);latest.current.onSelect(members[0]);return;}
    if(instance.zoom>=MAX_ZOOM-.1){setClusterIds(entry.cluster.ids);return;}
    setClusterIds([]);
    instance.update({location:{center:entry.cluster.position,zoom:clusterExpansionZoom(members,instance.zoom),duration:350}});
   };
   button.style.position='relative';button.style.transform='translate(-50%, -50%)';
   const entity=new ymaps.YMapMarker({coordinates:cluster.position,zIndex:1850,hideOutsideViewport:false},button);
   instance.addChild(entity);clusterMarkers.current.set(id,{entity,button,cluster});
  }
 },[grouped,selected?.id,ready,zoomBand]);

 useEffect(()=>{
  if(!ready||!map.current||!api.current)return;
  const instance=map.current,ymaps=api.current;
  if(route.current){instance.removeChild(route.current);route.current=null;}
  setRouteFailed(false);
  if(!selected)return;
  if(selected.route.length<2){if(validPoint(markerPosition(selected)))instance.update({location:{center:markerPosition(selected),zoom:11,duration:350}});return;}
  let active=true;
  const draw=(points:Point[])=>{if(!active)return;const feature=new ymaps.YMapFeature({id:'selected-route',geometry:{type:'LineString',coordinates:points},style:{stroke:[{color:'#0967d8',width:7,opacity:1}],simplificationRate:0}});route.current=feature;instance.addChild(feature);instance.update({location:{bounds:routeBounds(points),duration:600,easing:'ease-in-out'}});};
  setMessage('');
  if(selected.route_kind==='road')draw(selected.route);
  else buildRoadRoute(String(import.meta.env.VITE_YANDEX_MAPS_API_KEY||'').trim(),roadWaypoints(listingStops(selected),selected.route_guides||[])).then(result=>draw(result.route)).catch(error=>{if(active){setMessage(error.message);setRouteFailed(true);}});
  return()=>{active=false;if(map.current===instance&&route.current){instance.removeChild(route.current);route.current=null;}};
 },[selected?.id,selected?.route,selected?.route_kind,ready,routeAttempt]);

 useEffect(()=>{if(ready)scheme.current?.update?.({theme:dark?'dark':'light'});},[dark,ready]);

 const changeZoom=(delta:number)=>{const current=map.current;if(!current)return;current.update({location:{zoom:Math.max(4,Math.min(18,current.zoom+delta)),duration:180}});};
 const locate=()=>{if(!navigator.geolocation){setMessage('Bu qurilmada GPS mavjud emas.');return;}navigator.geolocation.getCurrentPosition(position=>{map.current?.update({location:{center:[position.coords.longitude,position.coords.latitude],zoom:12,duration:500,easing:'ease-in-out'}});setMessage('');},()=>setMessage('Joylashuv ruxsati berilmadi yoki GPS topilmadi.'),{timeout:15000,enableHighAccuracy:true});};

 return <div className="map-area"><div ref={root} className="map-canvas" aria-label="Yandex xaritasidagi O‘zbekiston logistika e’lonlari"/>
  <div className="map-controls"><button aria-label="Xaritani yaqinlashtirish" onClick={()=>changeZoom(1)}><Plus size={20}/></button><button aria-label="Xaritani uzoqlashtirish" onClick={()=>changeZoom(-1)}><Minus size={20}/></button><span/><button aria-label="Barcha topilgan e’lonlarni ko‘rsatish" disabled={!validItems.length} onClick={fitAll}><Maximize2 size={20}/></button><button aria-label="Mening joylashuvim" onClick={locate}><LocateFixed size={20}/></button><button aria-label="O‘zbekistonni ko‘rsatish" onClick={()=>map.current?.update({location:{center:[66.8,40.7],zoom:6.2,duration:500}})}><Layers size={20}/></button></div>
  {selected&&showCard&&!clusterItems.length&&<section className={`map-listing-card ${selected.kind}`} aria-label="Xaritadagi e’lon kartochkasi">
   <div className="map-card-top"><span className="map-card-type">{selected.kind==='cargo'?<Package size={17}/>:<Truck size={17}/>} {selected.kind==='cargo'?'Yuk e’loni':'Transport e’loni'}</span>{selected.owner_id===ownerId&&<span className="map-card-own">Sizning e’loningiz</span>}<button className="icon-button" aria-label="Xarita kartochkasini yopish" onClick={onDismiss}><X size={18}/></button></div>
   <h2>{selected.title}</h2>
   <div className="map-card-route"><div><i>A</i><span>{selected.origin}</span></div><div><i>B</i><span>{selected.destination}</span></div></div>
   <div className="map-card-specs"><span><Weight size={15}/>{selected.kind==='truck'?selected.free_weight:selected.weight} t {selected.kind==='truck'?'bo‘sh':''}</span><span>{bodies[selected.body]}</span><span><CalendarDays size={15}/>{prettyDate(selected.departure)}</span></div>
   {selected.verified&&<p className="map-card-verified"><ShieldCheck size={14}/> Profil tekshirilgan</p>}
   {detailError?<div className="map-card-error" role="status">{detailError}<button className="text-button" onClick={onRetryDetails}>Qayta urinish</button></div>:!selected.route.length&&<p className="map-card-loading" role="status">Yo‘nalish yuklanmoqda…</p>}
   <div className="map-card-price"><div><small>Taklif narxi</small><strong>{listingPriceLabel(selected)}</strong></div>{onSave&&<button className="icon-button" aria-pressed={saved} aria-label={saved?'E’lonni saqlanganlardan olish':'E’lonni saqlash'} onClick={onSave}><Bookmark size={20} fill={saved?'currentColor':'none'}/></button>}</div>
   <button className="primary full" onClick={onOpenDetails}>{selected.owner_id===ownerId?'E’lon tafsilotlari':'Ko‘rish va bog‘lanish'}<ArrowUpRight size={17}/></button>
  </section>}
  {clusterItems.length>0&&<section className="map-listing-card map-cluster-card" aria-label="Bir joydagi e’lonlar"><div className="map-card-top"><strong>Bu joyda {clusterItems.length} ta e’lon</strong><button className="icon-button" aria-label="Guruhni yopish" onClick={()=>setClusterIds([])}><X size={18}/></button></div><div className="map-cluster-list">{clusterItems.map(item=><button type="button" key={item.id} onClick={()=>{setClusterIds([]);onSelect(item);}}><span className={`listing-symbol ${item.kind}`}>{item.kind==='cargo'?<Package size={21}/>:<Truck size={21}/>}</span><span><strong>{item.origin} → {item.destination}</strong><small>{item.title} · {item.kind==='truck'?item.free_weight:item.weight} t</small><b>{listingPriceLabel(item)}</b></span><ArrowUpRight size={16}/></button>)}</div></section>}
  {message&&<div className="map-warning" role="status"><MapPin size={16}/><span>{message}</span>{(!ready||routeFailed)&&<button type="button" className="text-button" onClick={()=>ready?retryRoute(n=>n+1):retryMap(n=>n+1)}>Qayta urinish</button>}<button aria-label="Xabarni yopish" onClick={()=>setMessage('')}>×</button></div>}
  <div className="map-legend"><span><i className="dot green"/>Mashina</span><span><i className="dot orange"/>Yuk</span><span className="route-legend">— Tanlangan yo'nalish</span></div>
 </div>;
}
