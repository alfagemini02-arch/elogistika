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

// All map consumers share initialization, including the ready/configuration step.
// Map consumers share one JavaScript SDK instance. Route lines are drawn locally.
let yandexLoader:Promise<YandexApi>|null=null;
const yandexGlobal=()=> (window as typeof window&{ymaps3?:YandexApi}).ymaps3;

export function loadYandexMaps(key:string):Promise<YandexApi>{
 if(yandexLoader)return yandexLoader;
 const existing=yandexGlobal();
 const loaded=existing?Promise.resolve(existing):new Promise<YandexApi>((resolve,reject)=>{
  const script=document.createElement('script');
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
 yandexLoader=loaded.then(async api=>{
  await api.ready;
  return api;
 }).catch(error=>{yandexLoader=null;throw error;});
 return yandexLoader;
}
