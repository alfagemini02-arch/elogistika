import { useEffect, useRef, useState } from 'react';
import { LocateFixed, Minus, Plus, Layers, MapPin } from 'lucide-react';
import type { Listing, Point } from './domain';

type YEntity={update?:(props:Record<string,unknown>)=>void};
type YMapInstance={
 addChild:(entity:YEntity)=>YMapInstance;
 removeChild:(entity:YEntity)=>YMapInstance;
 update:(props:Record<string,unknown>)=>void;
 zoom:number;
 destroy?:()=>void;
};
type YandexApi={
 ready:Promise<void>;
 YMap:new (...args:any[])=>YMapInstance;
 YMapDefaultSchemeLayer:new (...args:any[])=>YEntity;
 YMapDefaultFeaturesLayer:new (...args:any[])=>YEntity;
 YMapMarker:new (...args:any[])=>YEntity;
 YMapFeature:new (...args:any[])=>YEntity;
};

let yandexLoader:Promise<YandexApi>|null=null;
const yandexGlobal=()=> (window as typeof window&{ymaps3?:YandexApi}).ymaps3;

function loadYandexMaps(key:string){
 if(yandexGlobal())return yandexGlobal()!.ready.then(()=>yandexGlobal()!);
 if(yandexLoader)return yandexLoader;
 yandexLoader=new Promise<YandexApi>((resolve,reject)=>{
  const script=document.createElement('script');
  script.src=`https://api-maps.yandex.ru/v3/?apikey=${encodeURIComponent(key)}&lang=ru_RU`;
  script.async=true;
  script.onload=async()=>{const api=yandexGlobal();if(!api){reject(new Error('Yandex Maps API yuklanmadi.'));return;}try{await api.ready;resolve(api);}catch{reject(new Error('Yandex Maps API ishga tushmadi.'));}};
  script.onerror=()=>reject(new Error('Yandex Maps API fayli yuklanmadi. API kaliti va domen cheklovini tekshiring.'));
  document.head.appendChild(script);
 });
 return yandexLoader;
}

function routeBounds(points:Point[]):[Point,Point]{
 const lng=points.map(p=>p[0]),lat=points.map(p=>p[1]);
 const minLng=Math.min(...lng),maxLng=Math.max(...lng),minLat=Math.min(...lat),maxLat=Math.max(...lat);
 const lngPad=Math.max(.08,(maxLng-minLng)*.16),latPad=Math.max(.06,(maxLat-minLat)*.16);
 return [[minLng-lngPad,minLat-latPad],[maxLng+lngPad,maxLat+latPad]];
}

export default function LogisticsMap({items,selected,onSelect,dark}:{items:Listing[];selected:Listing|null;onSelect:(item:Listing)=>void;dark:boolean}){
 const root=useRef<HTMLDivElement>(null),map=useRef<YMapInstance|null>(null),api=useRef<YandexApi|null>(null);
 const markers=useRef<YEntity[]>([]),route=useRef<YEntity|null>(null),latest=useRef({onSelect});latest.current={onSelect};
 const [ready,setReady]=useState(false),[message,setMessage]=useState('');

 useEffect(()=>{
  const key=String(import.meta.env.VITE_YANDEX_MAPS_API_KEY||'').trim();
  if(!key){setMessage('Yandex Maps API kaliti kiritilmagan. Vercel’da VITE_YANDEX_MAPS_API_KEY ni sozlang.');return;}
  if(!root.current)return;
  let active=true;
  loadYandexMaps(key).then(ymaps=>{
   if(!active||!root.current)return;
   api.current=ymaps;
   const instance=new ymaps.YMap(root.current,{location:{center:[66.8,40.7],zoom:6.2},theme:dark?'dark':'light',zoomRange:{min:4,max:18}},[
    new ymaps.YMapDefaultSchemeLayer({}),new ymaps.YMapDefaultFeaturesLayer({})
   ]);
   map.current=instance;setReady(true);setMessage('');
  }).catch(error=>{if(active)setMessage((error as Error).message);});
  return()=>{active=false;setReady(false);markers.current=[];route.current=null;map.current?.destroy?.();map.current=null;api.current=null;if(root.current)root.current.replaceChildren();};
 },[]);

 useEffect(()=>{
  if(!ready||!map.current||!api.current)return;
  const instance=map.current,ymaps=api.current;
  for(const marker of markers.current)instance.removeChild(marker);markers.current=[];
  for(const item of items){
   const position=item.kind==='truck'?item.position:item.pickup;
   const button=document.createElement('button');button.type='button';button.className=`yandex-marker ${item.kind}${selected?.id===item.id?' active':''}`;
   button.setAttribute('aria-label',`${item.kind==='truck'?'Mashina':'Yuk'}: ${item.origin} — ${item.destination}`);
   button.title=`${item.origin} → ${item.destination}\n${item.title}`;button.textContent=item.kind==='truck'?'🚚':'◆';
   button.addEventListener('click',event=>{event.stopPropagation();latest.current.onSelect(item);});
   const marker=new ymaps.YMapMarker({coordinates:position,zIndex:selected?.id===item.id?2200:1800,hideOutsideViewport:true},button);
   instance.addChild(marker);markers.current.push(marker);
  }
 },[items,selected?.id,ready]);

 useEffect(()=>{
  if(!ready||!map.current||!api.current)return;
  const instance=map.current,ymaps=api.current;
  if(route.current){instance.removeChild(route.current);route.current=null;}
  if(!selected||selected.route.length<2)return;
  const strokes=selected.route_kind==='road'
   ?[{color:'rgba(8,127,81,.18)',width:14},{color:'#087f51',width:4}]
   :[{color:'rgba(8,127,81,.16)',width:12},{color:'#087f51',width:4,dash:[10,8]}];
  const feature=new ymaps.YMapFeature({id:'selected-route',geometry:{type:'LineString',coordinates:selected.route},style:{stroke:strokes,simplificationRate:0}});
  route.current=feature;instance.addChild(feature);
  instance.update({location:{bounds:routeBounds(selected.route),duration:600,easing:'ease-in-out'}});
 },[selected?.id,selected?.route,selected?.route_kind,ready]);

 useEffect(()=>{if(ready&&map.current)map.current.update({theme:dark?'dark':'light'});},[dark,ready]);

 const changeZoom=(delta:number)=>{const current=map.current;if(!current)return;current.update({location:{zoom:Math.max(4,Math.min(18,current.zoom+delta)),duration:180}});};
 const locate=()=>{if(!navigator.geolocation){setMessage('Bu qurilmada GPS mavjud emas.');return;}navigator.geolocation.getCurrentPosition(position=>{map.current?.update({location:{center:[position.coords.longitude,position.coords.latitude],zoom:12,duration:500,easing:'ease-in-out'}});setMessage('');},()=>setMessage('Joylashuv ruxsati berilmadi yoki GPS topilmadi.'),{timeout:15000,enableHighAccuracy:true});};

 return <div className="map-area"><div ref={root} className="map-canvas" aria-label="Yandex xaritasidagi O‘zbekiston logistika e’lonlari"/>
  <div className="map-controls"><button aria-label="Xaritani yaqinlashtirish" onClick={()=>changeZoom(1)}><Plus size={20}/></button><button aria-label="Xaritani uzoqlashtirish" onClick={()=>changeZoom(-1)}><Minus size={20}/></button><span/><button aria-label="Mening joylashuvim" onClick={locate}><LocateFixed size={20}/></button><button aria-label="O‘zbekistonni ko‘rsatish" onClick={()=>map.current?.update({location:{center:[66.8,40.7],zoom:6.2,duration:500}})}><Layers size={20}/></button></div>
  {message&&<div className="map-warning" role="status"><MapPin size={16}/><span>{message}</span><button aria-label="Xabarni yopish" onClick={()=>setMessage('')}>×</button></div>}
  <div className="map-legend"><span><i className="dot green"/>Mashina</span><span><i className="dot orange"/>Yuk</span><span className="route-legend">- - Yo‘nalish</span></div>
 </div>;
}
