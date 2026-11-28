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
 route?:(options:{points:Point[];type:'driving';bounds?:boolean})=>Promise<{toRoute:()=>{geometry:{coordinates:Point[]};properties?:{bounds?:[Point,Point]}}}[]>;
 getDefaultConfig?:()=>{setApikeys:(keys:{router:string})=>void};
};

// Natural Earth 1:110m public-domain outline. The Yandex base layer keeps all neighbouring country borders visible.
const UZBEKISTAN_OUTLINE:Point[]=[[55.968191,41.308642],[55.928917,44.995858],[58.503127,45.586804],[58.689989,45.500014],[60.239972,44.784037],[61.05832,44.405817],[62.0133,43.504477],[63.185787,43.650075],[64.900824,43.728081],[66.098012,42.99766],[66.023392,41.994646],[66.510649,41.987644],[66.714047,41.168444],[67.985856,41.135991],[68.259896,40.662325],[68.632483,40.668681],[69.070027,41.384244],[70.388965,42.081308],[70.962315,42.266154],[71.259248,42.167711],[70.420022,41.519998],[71.157859,41.143587],[71.870115,41.3929],[73.055417,40.866033],[71.774875,40.145844],[71.014198,40.244366],[70.601407,40.218527],[70.45816,40.496495],[70.666622,40.960213],[69.329495,40.727824],[69.011633,40.086158],[68.536416,39.533453],[67.701429,39.580478],[67.44222,39.140144],[68.176025,38.901553],[68.392033,38.157025],[67.83,37.144994],[67.075782,37.356144],[66.518607,37.362784],[66.54615,37.974685],[65.215999,38.402695],[64.170223,38.892407],[63.518015,39.363257],[62.37426,40.053886],[61.882714,41.084857],[61.547179,41.26637],[60.465953,41.220327],[60.083341,41.425146],[59.976422,42.223082],[58.629011,42.751551],[57.78653,42.170553],[56.932215,41.826026],[57.096391,41.32231],[55.968191,41.308642]];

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
   const routerKey=String(import.meta.env.VITE_YANDEX_ROUTER_API_KEY||'').trim();if(routerKey&&ymaps.getDefaultConfig)ymaps.getDefaultConfig().setApikeys({router:routerKey});
   api.current=ymaps;
   const instance=new ymaps.YMap(root.current,{location:{center:[66.8,40.7],zoom:6.2},theme:dark?'dark':'light',zoomRange:{min:4,max:18},worldOptions:{cyclicalX:false,cyclicalY:false}},[
    new ymaps.YMapDefaultSchemeLayer({}),new ymaps.YMapDefaultFeaturesLayer({})
   ]);
   instance.addChild(new ymaps.YMapFeature({id:'uzbekistan-outline',geometry:{type:'Polygon',coordinates:[UZBEKISTAN_OUTLINE]},style:{fill:'rgba(8,127,81,.09)',stroke:[{color:'#087f51',width:3},{color:'rgba(255,255,255,.82)',width:1}]}}));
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
  let active=true;
  const draw=(points:Point[],road:boolean)=>{if(!active)return;const strokes=road?[{color:'rgba(255,255,255,.92)',width:10},{color:'#087f51',width:5}]:[{color:'rgba(255,255,255,.85)',width:9},{color:'#087f51',width:4,dash:[10,8]}];const feature=new ymaps.YMapFeature({id:'selected-route',geometry:{type:'LineString',coordinates:points},style:{stroke:strokes,simplificationRate:0}});route.current=feature;instance.addChild(feature);instance.update({location:{bounds:routeBounds(points),duration:600,easing:'ease-in-out'}});};
  const routerKey=String(import.meta.env.VITE_YANDEX_ROUTER_API_KEY||'').trim();
  if(routerKey&&ymaps.route){ymaps.route({points:[selected.pickup,selected.dropoff],type:'driving',bounds:true}).then(routes=>{const road=routes[0]?.toRoute();if(!road?.geometry.coordinates.length)throw new Error('Yo‘l topilmadi.');draw(road.geometry.coordinates,true);setMessage('');}).catch(()=>{draw(selected.route,false);setMessage('Avtomobil yo‘li olinmadi. Hozircha taxminiy yo‘nalish ko‘rsatildi.');});}
  else{draw(selected.route,false);setMessage('Yo‘llar ustidan marshrut uchun VITE_YANDEX_ROUTER_API_KEY ni sozlang.');}
  return()=>{active=false;};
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
