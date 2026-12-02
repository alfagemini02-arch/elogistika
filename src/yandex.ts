import type { Point } from './domain';

export type YEntity={update?:(props:Record<string,unknown>)=>void};
export type YMapInstance={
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
};

// All map consumers share initialization of the v3 display SDK.
let yandexLoader:Promise<YandexApi>|null=null;
const yandexGlobal=()=> (window as typeof window&{ymaps3?:YandexApi}).ymaps3;

export function routeBounds(points:Point[]):[Point,Point]{
 let minLng=Infinity,maxLng=-Infinity,minLat=Infinity,maxLat=-Infinity;
 for(const [lng,lat] of points){
  minLng=Math.min(minLng,lng);maxLng=Math.max(maxLng,lng);
  minLat=Math.min(minLat,lat);maxLat=Math.max(maxLat,lat);
 }
 const lngPad=Math.max(.08,(maxLng-minLng)*.16),latPad=Math.max(.06,(maxLat-minLat)*.16);
 return [[minLng-lngPad,minLat-latPad],[maxLng+lngPad,maxLat+latPad]];
}

export function loadYandexMaps(key:string):Promise<YandexApi>{
 if(yandexLoader)return yandexLoader;
 const existing=yandexGlobal();
 let cancel=()=>{};
 const loaded=existing?Promise.resolve(existing):new Promise<YandexApi>((resolve,reject)=>{
  const script=document.createElement('script');
  cancel=()=>{script.onload=null;script.onerror=null;script.remove();};
  script.src=`https://api-maps.yandex.ru/v3/?apikey=${encodeURIComponent(key)}&lang=ru_RU`;
  script.async=true;
  script.onload=()=>{
   const api=yandexGlobal();
   if(api)resolve(api);
   else {script.remove();reject(new Error('Yandex Maps API yuklanmadi.'));}
  };
  script.onerror=()=>{
   script.remove();
   reject(new Error('Yandex Maps API fayli yuklanmadi. API kaliti va domen cheklovini tekshiring.'));
  };
  document.head.appendChild(script);
 });
 const attempt=new Promise<YandexApi>((resolve,reject)=>{
  const timer=setTimeout(()=>reject(new Error('Xarita xizmati vaqtida javob bermadi. Qayta urinib ko‘ring.')),12000);
  loaded.then(async api=>{await api.ready;return api;}).then(resolve,reject).finally(()=>clearTimeout(timer));
 });
 yandexLoader=attempt.catch(error=>{cancel();yandexLoader=null;throw error;});
 return yandexLoader;
}

// Anchor a separate wrapper so button hover/rotation cannot move the coordinate.
export function markerContent(button:HTMLButtonElement):HTMLDivElement{
 const anchor=document.createElement('div');
 anchor.className='map-marker-anchor';
 anchor.style.cssText='position:absolute;left:0;top:0;width:0;height:0;overflow:visible';
 button.style.position='absolute';button.style.left='0';button.style.top='0';
 button.style.margin='0';button.style.transform='translate(-50%, -50%)';
 button.style.translate='none';button.style.rotate='none';
 anchor.appendChild(button);return anchor;
}
