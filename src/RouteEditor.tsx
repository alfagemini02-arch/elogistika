import { useEffect, useRef, useState } from 'react';
import { api } from './client';
import { loadYandexMaps } from './Map';
import { cities, distance, pointSchema, type Point, type Stop } from './domain';
export type { Stop } from './domain';


export default function RouteEditor({stops,onChange,demo=false}:{stops:Stop[];onChange:(stops:Stop[])=>void;demo?:boolean}){
 const [active,setActive]=useState(0);
 const [query,setQuery]=useState('');
 const [results,setResults]=useState<Stop[]>([]);
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const [preview,setPreview]=useState<{route:Point[];route_kind:string;distance_km:number}|null>(null);
 const root=useRef<HTMLDivElement>(null);
 const map=useRef<any>(null);
 const sdk=useRef<any>(null);
 const entities=useRef<any[]>([]);
 const latest=useRef({stops,active,onChange});
 latest.current={stops,active,onChange};
 const [ready,setReady]=useState(false);
 const revision=useRef(0);
 useEffect(()=>{revision.current++;setPreview(null);setResults([]);},[stops]);
 const activeRef=useRef(active);activeRef.current=active;
 function choose(point:Point,label?:string,index=latest.current.active){
  if(!pointSchema.safeParse(point).success){setError('Tanlangan nuqta xizmat hududidan tashqarida.');return;}
  const current=latest.current;
  const target=index;
  current.onChange(current.stops.map((stop,index)=>index===target?{...stop,point,label:label||stop.label}:stop));
 }
 useEffect(()=>{
  let alive=true;
  const key=String(import.meta.env.VITE_YANDEX_MAPS_API_KEY||'');
  if(!key){setError('Xarita kaliti sozlanmagan.');return;}
  loadYandexMaps(key).then(api=>{
   if(!alive||!root.current)return;
   sdk.current=api;
   map.current=new api.YMap(root.current,{location:{center:latest.current.stops[0].point,zoom:9}},[
    new api.YMapDefaultSchemeLayer({}),new api.YMapDefaultFeaturesLayer({}),
    new api.YMapListener({layer:'any',onClick:(_object:unknown,event:{coordinates:Point})=>choose(event.coordinates)})
   ]);
   setReady(true);
  }).catch(e=>{if(alive)setError(e.message);});
  return()=>{alive=false;revision.current++;entities.current=[];setReady(false);map.current?.destroy?.();map.current=null;};
 },[]);
 useEffect(()=>{
  if(!ready||!map.current)return;
  const instance=map.current,api=sdk.current;
  entities.current.forEach(entity=>instance.removeChild(entity));
  entities.current=[];
  stops.forEach((stop,index)=>{
   const button=document.createElement('button');
   button.type='button';button.className='route-stop-marker'+(index===active?' selected':'');
   button.textContent=String(index+1);button.onclick=(event)=>{event.stopPropagation();setActive(index);};
   const marker=new api.YMapMarker({coordinates:stop.point},button);
   instance.addChild(marker);entities.current.push(marker);
  });
  const line=new api.YMapFeature({geometry:{type:'LineString',coordinates:preview?.route||stops.map(stop=>stop.point)},style:{stroke:[{color:'#0967d8',width:4,...(preview?.route_kind!=='road'?{dash:[8,6]}:{})}]}});
  instance.addChild(line);entities.current.push(line);
 },[stops,active,ready,preview]);

 async function search(){
  setBusy(true);setError('');
  try{if(demo)throw new Error('Demo rejimida shahar ro‘yxati yoki xaritadan foydalaning.');const response=await api<{items:Stop[]}>('geocode','GET',undefined,{q:query});setResults(response.items);if(!response.items.length)setError('Manzil topilmadi. Xaritadan tanlang.');}
  catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 function locate(){
  setError('');
  if(!navigator.geolocation){setError('Joylashuvni aniqlash mavjud emas.');return;}
  const target=active,version=revision.current;
  navigator.geolocation.getCurrentPosition(position=>{
   if(version!==revision.current||target!==activeRef.current)return;
   const point:Point=[position.coords.longitude,position.coords.latitude];
   choose(point,undefined,target);map.current?.update({location:{center:point,zoom:15}});
  },()=>setError('GPS olinmadi. Ruxsatni tekshiring yoki xaritadan tanlang.'),{enableHighAccuracy:true,timeout:15000});
 }
 function move(index:number,delta:number){
  const next=[...stops];[next[index],next[index+delta]]=[next[index+delta],next[index]];
  onChange(next);setActive(index+delta);
 }
 return <section className="route-editor">
  <label className="field"><span>{active+1}-bekat uchun shahar</span><select value="" onChange={e=>{if(e.target.value){choose(cities[e.target.value],e.target.value);map.current?.update({location:{center:cities[e.target.value],zoom:12}});}}}><option value="">Shaharni tanlash</option>{Object.keys(cities).map(city=><option key={city}>{city}</option>)}</select><small>Shahar tanlang, so‘ng xaritada aniq manzilni belgilang.</small></label>
  <div className="route-stop-list">{stops.map((stop,index)=><div className={index===active?'route-stop active':'route-stop'} key={index}>
   <button type="button" onClick={()=>{setActive(index);map.current?.update({location:{center:stop.point,zoom:13}});}}>{index+1}</button>
   <input aria-label={`Bekat ${index+1} manzili`} required minLength={2} maxLength={100} value={stop.label} onChange={e=>onChange(stops.map((s,i)=>i===index?{...s,label:e.target.value}:s))}/>
   <button type="button" disabled={index===0} onClick={()=>move(index,-1)} aria-label="Bekatni yuqoriga">↑</button>
   <button type="button" disabled={index===stops.length-1} onClick={()=>move(index,1)} aria-label="Bekatni pastga">↓</button>
   {stops.length>2&&<button type="button" onClick={()=>{onChange(stops.filter((_,i)=>i!==index));setActive(0);}} aria-label="Bekatni olib tashlash">×</button>}
  </div>)}</div>
  <button type="button" className="secondary" disabled={stops.length>=12} onClick={()=>{onChange([...stops.slice(0,-1),{label:'Oraliq bekat',point:stops[active].point,note:''},stops[stops.length-1]]);setActive(stops.length-1);}}>＋ Oraliq bekat</button>
  <p>{active+1}-bekat uchun xaritada kerakli joyni bosing. Manzil nomini tekshiring.</p>
  <div className="route-search"><input aria-label="Manzil qidirish" placeholder="Shahar, ko‘cha yoki ombor" value={query} onChange={e=>setQuery(e.target.value)}/><button type="button" className="secondary" disabled={busy||query.trim().length<2} onClick={()=>void search()}>Qidirish</button><button type="button" className="secondary" onClick={locate}>Mening joyim</button></div>
  {results.map((result,index)=><button type="button" className="address-result" key={index} onClick={()=>{choose(result.point,result.label);setResults([]);map.current?.update({location:{center:result.point,zoom:15}});}}>{result.label}</button>)}
  <div className="route-picker-map" ref={root}/>
  <label className="field"><span>Darvoza va mo‘ljal</span><input maxLength={300} value={stops[active]?.note||''} onChange={e=>onChange(stops.map((s,i)=>i===active?{...s,note:e.target.value}:s))}/></label>
  <button type="button" className="secondary" disabled={busy} onClick={async()=>{setBusy(true);setError('');try{const version=revision.current,points=stops.map(stop=>stop.point);const result=demo?{route:points,route_kind:'approximate',distance_km:Math.round(points.slice(1).reduce((sum,p,i)=>sum+distance(points[i],p),0))}:await api<{route:Point[];route_kind:string;distance_km:number}>('route-preview','POST',{points});if(version===revision.current)setPreview(result);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>Marshrutni hisoblash</button>
  {preview&&<p>{preview.distance_km} km · {preview.route_kind==='road'?'Avtomobil yo‘li':'Taxminiy yo‘nalish'}</p>}
  {error&&<div className="form-error" role="alert">{error}</div>}
 </section>;
}
