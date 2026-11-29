import { useEffect, useRef, useState } from 'react';
import { LocateFixed, Minus, Plus, Layers, MapPin } from 'lucide-react';
import { distance, listingRoutePoints, type Listing, type Point } from './domain';

type YEntity={update?:(props:Record<string,unknown>)=>void};
type YMapInstance={
 addChild:(entity:YEntity)=>YMapInstance;
 removeChild:(entity:YEntity)=>YMapInstance;
 update:(props:Record<string,unknown>)=>void;
 zoom:number;
 destroy?:()=>void;
};
export type YandexApi={
 ready:Promise<void>;
 YMap:new (...args:any[])=>YMapInstance;
 YMapDefaultSchemeLayer:new (...args:any[])=>YEntity;
 YMapDefaultFeaturesLayer:new (...args:any[])=>YEntity;
 YMapMarker:new (...args:any[])=>YEntity;
 YMapListener:new (...args:any[])=>YEntity;
 YMapFeature:new (...args:any[])=>YEntity;
 route?:(options:{points:Point[];type:'driving';bounds?:boolean})=>Promise<{toRoute:()=>{geometry:{coordinates:Point[]};properties?:{bounds?:[Point,Point];length?:number}}}[]>;
 getDefaultConfig?:()=>{setApikeys:(keys:{router:string})=>void};
};

type BorderGeometry={type:'Polygon';coordinates:Point[][]}|{type:'MultiPolygon';coordinates:Point[][][]};
type BorderCollection={features?:{geometry?:BorderGeometry}[]};

let yandexLoader:Promise<YandexApi>|null=null;
let borderLoader:Promise<Point[][][]>|null=null;
const yandexGlobal=()=> (window as typeof window&{ymaps3?:YandexApi}).ymaps3;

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

export function loadYandexMaps(key:string){
 if(yandexGlobal())return yandexGlobal()!.ready.then(()=>{const api=yandexGlobal()!;api.getDefaultConfig?.().setApikeys({router:key});return api;});
 if(yandexLoader)return yandexLoader;
 yandexLoader=new Promise<YandexApi>((resolve,reject)=>{
  const script=document.createElement('script');
  script.src=`https://api-maps.yandex.ru/v3/?apikey=${encodeURIComponent(key)}&lang=ru_RU`;
  script.async=true;
  script.onload=async()=>{const api=yandexGlobal();if(!api){reject(new Error('Yandex Maps API yuklanmadi.'));return;}try{await api.ready;api.getDefaultConfig?.().setApikeys({router:key});resolve(api);}catch{reject(new Error('Yandex Maps API ishga tushmadi.'));}};
  script.onerror=()=>reject(new Error('Yandex Maps API fayli yuklanmadi. API kaliti va domen cheklovini tekshiring.'));
  document.head.appendChild(script);
 }).catch(error=>{yandexLoader=null;throw error;});
 return yandexLoader;
}

export function routeBounds(points:Point[]):[Point,Point]{
 const lng=points.map(p=>p[0]),lat=points.map(p=>p[1]);
 const minLng=Math.min(...lng),maxLng=Math.max(...lng),minLat=Math.min(...lat),maxLat=Math.max(...lat);
 const lngPad=Math.max(.08,(maxLng-minLng)*.16),latPad=Math.max(.06,(maxLat-minLat)*.16);
 return [[minLng-lngPad,minLat-latPad],[maxLng+lngPad,maxLat+latPad]];
}

export async function buildDrivingRoute(ymaps:YandexApi,points:Point[]){
 if(points.length<2||!ymaps.route)throw new Error('Yandex avtomobil marshruti mavjud emas.');
 const results=await ymaps.route({points,type:'driving',bounds:true});
 const feature=results[0]?.toRoute(),coordinates=feature?.geometry?.coordinates;
 if(!Array.isArray(coordinates)||coordinates.length<2||coordinates.some(point=>!Array.isArray(point)||point.length!==2||!point.every(Number.isFinite)))throw new Error('Yandex avtomobil marshrutini qaytarmadi.');
 if(distance(coordinates[0],points[0])>3||distance(coordinates.at(-1)!,points.at(-1)!)>3)throw new Error('Marshrut tanlangan nuqtalardan juda uzoqda qurildi.');
 const calculated=coordinates.slice(1).reduce((sum,point,index)=>sum+distance(coordinates[index],point),0);
 const meters=Number(feature.properties?.length||0),distance_km=Math.round((meters>0?meters/1000:calculated)*10)/10;
 if(!Number.isFinite(distance_km)||distance_km<=0)throw new Error('Marshrut masofasi aniqlanmadi.');
 return {route:coordinates,route_kind:'road' as const,distance_km,bounds:feature.properties?.bounds||routeBounds(coordinates)};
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
   const instance=new ymaps.YMap(root.current,{location:{center:[66.8,40.7],zoom:6.2},theme:dark?'dark':'light',zoomRange:{min:4,max:18},worldOptions:{cyclicalX:false,cyclicalY:false}},[
    new ymaps.YMapDefaultSchemeLayer({}),new ymaps.YMapDefaultFeaturesLayer({})
   ]);
   map.current=instance;setReady(true);setMessage('');
   void loadUzbekistanBorder().then(polygons=>{if(!active)return;polygons.forEach((coordinates,index)=>instance.addChild(new ymaps.YMapFeature({id:`uzbekistan-border-${index}`,geometry:{type:'Polygon',coordinates},style:{fill:'rgba(8,127,81,.08)',stroke:[{color:'rgba(255,255,255,.78)',width:6},{color:'#087f84',width:2.5}]}})));}).catch(error=>{if(active)setMessage((error as Error).message);});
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
  const draw=(points:Point[])=>{if(!active)return;const feature=new ymaps.YMapFeature({id:'selected-route',geometry:{type:'LineString',coordinates:points},style:{stroke:[{color:'rgba(255,255,255,.92)',width:10},{color:'#087f51',width:5}],simplificationRate:0}});route.current=feature;instance.addChild(feature);instance.update({location:{bounds:routeBounds(points),duration:600,easing:'ease-in-out'}});};
  if(selected.route_kind==='road')draw(selected.route);
  else void buildDrivingRoute(ymaps,listingRoutePoints(selected)).then(result=>{draw(result.route);setMessage('');}).catch(()=>{if(active)setMessage('Bu e’lonning avtomobil marshrutini Yandex orqali hisoblab bo‘lmadi. To‘g‘ri chiziq ko‘rsatilmaydi.');});
  return()=>{active=false;};
 },[selected?.id,selected?.route,selected?.route_kind,ready]);

 useEffect(()=>{if(ready&&map.current)map.current.update({theme:dark?'dark':'light'});},[dark,ready]);

 const changeZoom=(delta:number)=>{const current=map.current;if(!current)return;current.update({location:{zoom:Math.max(4,Math.min(18,current.zoom+delta)),duration:180}});};
 const locate=()=>{if(!navigator.geolocation){setMessage('Bu qurilmada GPS mavjud emas.');return;}navigator.geolocation.getCurrentPosition(position=>{map.current?.update({location:{center:[position.coords.longitude,position.coords.latitude],zoom:12,duration:500,easing:'ease-in-out'}});setMessage('');},()=>setMessage('Joylashuv ruxsati berilmadi yoki GPS topilmadi.'),{timeout:15000,enableHighAccuracy:true});};

 return <div className="map-area"><div ref={root} className="map-canvas" aria-label="Yandex xaritasidagi O‘zbekiston logistika e’lonlari"/>
  <div className="map-controls"><button aria-label="Xaritani yaqinlashtirish" onClick={()=>changeZoom(1)}><Plus size={20}/></button><button aria-label="Xaritani uzoqlashtirish" onClick={()=>changeZoom(-1)}><Minus size={20}/></button><span/><button aria-label="Mening joylashuvim" onClick={locate}><LocateFixed size={20}/></button><button aria-label="O‘zbekistonni ko‘rsatish" onClick={()=>map.current?.update({location:{center:[66.8,40.7],zoom:6.2,duration:500}})}><Layers size={20}/></button></div>
  {message&&<div className="map-warning" role="status"><MapPin size={16}/><span>{message}</span><button aria-label="Xabarni yopish" onClick={()=>setMessage('')}>×</button></div>}
  <div className="map-legend"><span><i className="dot green"/>Mashina</span><span><i className="dot orange"/>Yuk</span><span className="route-legend">— Avtomobil yo‘li</span></div>
 </div>;
}
