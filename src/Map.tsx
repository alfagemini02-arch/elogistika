import { useEffect, useMemo, useRef, useState } from 'react';
import { LocateFixed, Minus, Plus, Layers, MapPin } from 'lucide-react';
import { type Listing, type Point } from './domain';

import { loadYandexMaps, markerContent, routeBounds, type YandexApi, type YEntity, type YMapInstance } from './yandex';
import { buildRoadRoute, roadWaypoints } from './yandexRoute';
import { listingStops } from './domain';
export { loadYandexMaps, type YandexApi } from './yandex';

type BorderGeometry={type:'Polygon';coordinates:Point[][]}|{type:'MultiPolygon';coordinates:Point[][][]};
type BorderCollection={features?:{geometry?:BorderGeometry}[]};

type MapCluster={position:Point;count:number};
const markerPosition=(item:Listing)=>item.kind==='truck'?item.position:item.pickup;

function groupMarkers(items:Listing[],selectedId:string|undefined,zoom:number){
 const clusters=new Map<string,MapCluster>();
 if(zoom>=11)return {individual:items,clusters};
 const size=.65*2**(6-zoom),cells=new Map<string,Listing[]>(),individual:Listing[]=[];
 for(const item of items){
  if(item.id===selectedId){individual.push(item);continue;}
  const [lng,lat]=markerPosition(item);
  const cell=zoom+':'+Math.floor(lng/size)+':'+Math.floor(lat/size);
  const group=cells.get(cell);
  if(group)group.push(item);else cells.set(cell,[item]);
 }
 for(const [cell,members] of cells){
  if(members.length===1){individual.push(members[0]);continue;}
  const center:Point=[0,0];
  for(const member of members){const [lng,lat]=markerPosition(member);center[0]+=lng;center[1]+=lat;}
  clusters.set(cell,{position:[center[0]/members.length,center[1]/members.length],count:members.length});
 }
 return {individual,clusters};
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


export default function LogisticsMap({items,selected,onSelect,dark}:{items:Listing[];selected:Listing|null;onSelect:(item:Listing)=>void;dark:boolean}){
 const root=useRef<HTMLDivElement>(null),map=useRef<YMapInstance|null>(null),api=useRef<YandexApi|null>(null);
 const markers=useRef(new Map<string,{entity:YEntity;button:HTMLButtonElement;item:Listing;position:Point;active:boolean}>());
 const clusterMarkers=useRef(new Map<string,{entity:YEntity;button:HTMLButtonElement;cluster:MapCluster}>());
 const [zoomBand,setZoomBand]=useState(6),zoomBandRef=useRef(6);
 const grouped=useMemo(()=>groupMarkers(items,selected?.id,zoomBand),[items,selected?.id,zoomBand]);
 const route=useRef<YEntity|null>(null),scheme=useRef<YEntity|null>(null),latest=useRef({onSelect,dark});latest.current={onSelect,dark};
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
   const caption=item.origin+' → '+item.destination+'\n'+item.title;
   const previous=markers.current.get(item.id);
   if(previous){
    if(previous.button.title!==caption){previous.button.title=caption;previous.button.setAttribute('aria-label',caption);}
    if(previous.active!==active){previous.button.classList.toggle('active',active);previous.active=active;previous.entity.update?.({zIndex:active?2200:1800});}
    if(previous.position[0]!==position[0]||previous.position[1]!==position[1]){previous.entity.update?.({coordinates:position});previous.position=position;}
    previous.item=item;continue;
   }
   const button=document.createElement('button');button.type='button';button.className=`yandex-marker ${item.kind}${selected?.id===item.id?' active':''}`;
   button.setAttribute('aria-label',`${item.kind==='truck'?'Mashina':'Yuk'}: ${item.origin} — ${item.destination}`);
   button.title=`${item.origin} → ${item.destination}\n${item.title}`;button.textContent=item.kind==='truck'?'🚚':'◆';
   button.addEventListener('click',event=>{event.stopPropagation();const entry=markers.current.get(item.id);if(entry)latest.current.onSelect(entry.item);});
   const marker=new ymaps.YMapMarker({coordinates:position,zIndex:selected?.id===item.id?2200:1800,hideOutsideViewport:true},markerContent(button));
   instance.addChild(marker);markers.current.set(item.id,{entity:marker,button,item,position,active});
  }
  for(const [id,entry] of clusterMarkers.current){
   if(!grouped.clusters.has(id)){instance.removeChild(entry.entity);clusterMarkers.current.delete(id);}
  }
  for(const [id,cluster] of grouped.clusters){
   const previous=clusterMarkers.current.get(id),label=cluster.count+' ta e’lon. Yaqinlashtirish';
   if(previous){
    if(previous.cluster.count!==cluster.count){previous.button.textContent=String(cluster.count);previous.button.setAttribute('aria-label',label);}
    if(previous.cluster.position.some((coordinate,index)=>coordinate!==cluster.position[index]))previous.entity.update?.({coordinates:cluster.position});
    previous.cluster=cluster;continue;
   }
   const button=document.createElement('button');
   button.type='button';button.className='map-marker-cluster';button.textContent=String(cluster.count);button.setAttribute('aria-label',label);
   button.onclick=event=>{
    event.stopPropagation();
    const entry=clusterMarkers.current.get(id);
    if(entry)instance.update({location:{center:entry.cluster.position,zoom:Math.min(11,instance.zoom+2),duration:280}});
   };
   const entity=new ymaps.YMapMarker({coordinates:cluster.position,zIndex:1850,hideOutsideViewport:true},markerContent(button));
   instance.addChild(entity);clusterMarkers.current.set(id,{entity,button,cluster});
  }
 },[grouped,selected?.id,ready]);

 useEffect(()=>{
  if(!ready||!map.current||!api.current)return;
  const instance=map.current,ymaps=api.current;
  if(route.current){instance.removeChild(route.current);route.current=null;}
  setRouteFailed(false);
  if(!selected||selected.route.length<2)return;
  let active=true;
  const draw=(points:Point[])=>{if(!active)return;const feature=new ymaps.YMapFeature({id:'selected-route',geometry:{type:'LineString',coordinates:points},style:{stroke:[{color:'#0967d8',width:7,opacity:1}],simplificationRate:0}});route.current=feature;instance.addChild(feature);instance.update({location:{bounds:routeBounds(points),duration:600,easing:'ease-in-out'}});};
  setMessage('');
  if(selected.route_kind==='road')draw(selected.route);
  else buildRoadRoute(String(import.meta.env.VITE_YANDEX_MAPS_API_KEY||'').trim(),roadWaypoints(listingStops(selected),selected.route_guides||[])).then(result=>draw(result.route)).catch(error=>{if(active){setMessage(error.message);setRouteFailed(true);}});
  return()=>{active=false;};
 },[selected?.id,selected?.route,selected?.route_kind,ready,routeAttempt]);

 useEffect(()=>{if(ready)scheme.current?.update?.({theme:dark?'dark':'light'});},[dark,ready]);

 const changeZoom=(delta:number)=>{const current=map.current;if(!current)return;current.update({location:{zoom:Math.max(4,Math.min(18,current.zoom+delta)),duration:180}});};
 const locate=()=>{if(!navigator.geolocation){setMessage('Bu qurilmada GPS mavjud emas.');return;}navigator.geolocation.getCurrentPosition(position=>{map.current?.update({location:{center:[position.coords.longitude,position.coords.latitude],zoom:12,duration:500,easing:'ease-in-out'}});setMessage('');},()=>setMessage('Joylashuv ruxsati berilmadi yoki GPS topilmadi.'),{timeout:15000,enableHighAccuracy:true});};

 return <div className="map-area"><div ref={root} className="map-canvas" aria-label="Yandex xaritasidagi O‘zbekiston logistika e’lonlari"/>
  <div className="map-controls"><button aria-label="Xaritani yaqinlashtirish" onClick={()=>changeZoom(1)}><Plus size={20}/></button><button aria-label="Xaritani uzoqlashtirish" onClick={()=>changeZoom(-1)}><Minus size={20}/></button><span/><button aria-label="Mening joylashuvim" onClick={locate}><LocateFixed size={20}/></button><button aria-label="O‘zbekistonni ko‘rsatish" onClick={()=>map.current?.update({location:{center:[66.8,40.7],zoom:6.2,duration:500}})}><Layers size={20}/></button></div>
  {message&&<div className="map-warning" role="status"><MapPin size={16}/><span>{message}</span>{(!ready||routeFailed)&&<button type="button" className="text-button" onClick={()=>ready?retryRoute(n=>n+1):retryMap(n=>n+1)}>Qayta urinish</button>}<button aria-label="Xabarni yopish" onClick={()=>setMessage('')}>×</button></div>}
  <div className="map-legend"><span><i className="dot green"/>Mashina</span><span><i className="dot orange"/>Yuk</span><span className="route-legend">— Tanlangan yo'nalish</span></div>
 </div>;
}
