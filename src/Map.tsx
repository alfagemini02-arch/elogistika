import { useEffect, useRef, useState } from 'react';
import maplibregl, { type GeoJSONSource, type Map as MapInstance } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { LocateFixed, Minus, Plus, Layers, MapPin } from 'lucide-react';
import type { Listing } from './domain';

export default function LogisticsMap({items,selected,onSelect,dark}:{items:Listing[];selected:Listing|null;onSelect:(item:Listing)=>void;dark:boolean}){
 const root=useRef<HTMLDivElement>(null), map=useRef<MapInstance|null>(null),latest=useRef({items,onSelect});latest.current={items,onSelect};
 const [ready,setReady]=useState(false),[message,setMessage]=useState('');
 useEffect(()=>{
  if(!root.current)return;
  let m:MapInstance;
  try{m=new maplibregl.Map({container:root.current,style:{version:8,sources:{base:{type:'raster',tiles:[import.meta.env.VITE_MAP_TILE_URL||'https://tile.openstreetmap.org/{z}/{x}/{y}.png'],tileSize:256,attribution:import.meta.env.VITE_MAP_ATTRIBUTION||'© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors'}},layers:[{id:'basemap',type:'raster',source:'base',paint:{'raster-saturation':-.6,'raster-contrast':-.12}}]},center:[67.8,40.7],zoom:6.4,minZoom:4,maxZoom:17,attributionControl:{compact:true}});}catch{setMessage('Qurilmada WebGL xaritasi ishlamadi. E’lonlar ro‘yxatidan foydalaning.');return;}
  map.current=m;
  m.on('error',()=>setMessage('Xarita qatlami yuklanmadi. Internet yoki xarita provayderini tekshiring. Ro‘yxat ishlashda davom etadi.'));
  m.on('load',()=>{
   const empty:GeoJSON.FeatureCollection={type:'FeatureCollection',features:[]};
   m.addSource('route',{type:'geojson',data:empty});
   m.addLayer({id:'route-glow',type:'line',source:'route',paint:{'line-color':'#10a36e','line-width':18,'line-opacity':.13},layout:{'line-cap':'round','line-join':'round'}});
   m.addLayer({id:'route-line',type:'line',source:'route',paint:{'line-color':'#087f51','line-width':4,'line-dasharray':[2,1]},layout:{'line-cap':'round','line-join':'round'}});
   m.addSource('pins',{type:'geojson',data:empty,cluster:true,clusterMaxZoom:9,clusterRadius:36});
   m.addLayer({id:'clusters',type:'circle',source:'pins',filter:['has','point_count'],paint:{'circle-color':'#087f51','circle-radius':20,'circle-stroke-width':6,'circle-stroke-color':'#ffffff','circle-opacity':.9}});
   for(const kind of ['truck','cargo']){
    const canvas=document.createElement('canvas');canvas.width=64;canvas.height=64;const ctx=canvas.getContext('2d')!;
    ctx.fillStyle=kind==='truck'?'#087f51':'#ed8b29';ctx.beginPath();ctx.arc(32,30,25,0,Math.PI*2);ctx.fill();ctx.strokeStyle='white';ctx.lineWidth=3;ctx.stroke();
    ctx.strokeStyle='white';ctx.lineWidth=2.5;ctx.lineJoin='round';
    if(kind==='truck'){ctx.strokeRect(17,22,20,14);ctx.beginPath();ctx.moveTo(37,26);ctx.lineTo(44,26);ctx.lineTo(49,32);ctx.lineTo(49,36);ctx.lineTo(37,36);ctx.stroke();for(const x of [24,42]){ctx.beginPath();ctx.arc(x,38,3,0,Math.PI*2);ctx.stroke();}}
    else{ctx.beginPath();ctx.moveTo(21,24);ctx.lineTo(32,18);ctx.lineTo(43,24);ctx.lineTo(43,38);ctx.lineTo(32,44);ctx.lineTo(21,38);ctx.closePath();ctx.moveTo(21,24);ctx.lineTo(32,30);ctx.lineTo(43,24);ctx.moveTo(32,30);ctx.lineTo(32,44);ctx.stroke();}
    m.addImage(kind,ctx.getImageData(0,0,64,64),{pixelRatio:2});
   }
   m.addLayer({id:'pins-icons',type:'symbol',source:'pins',filter:['!', ['has','point_count']],layout:{'icon-image':['get','kind'],'icon-size':1.15,'icon-allow-overlap':true}});
   m.on('click','pins-icons',e=>{const id=e.features?.[0]?.properties?.id;const item=latest.current.items.find(i=>i.id===id);if(item)latest.current.onSelect(item);});
   m.on('click','clusters',async e=>{const f=e.features?.[0];if(!f||f.geometry.type!=='Point')return;const zoom=await (m.getSource('pins') as GeoJSONSource).getClusterExpansionZoom(Number(f.properties.cluster_id));m.easeTo({center:f.geometry.coordinates as [number,number],zoom});});
   for(const layer of ['pins-icons','clusters']){m.on('mouseenter',layer,()=>{m.getCanvas().style.cursor='pointer';});m.on('mouseleave',layer,()=>{m.getCanvas().style.cursor='';});}
   setReady(true);
  });
  return()=>{setReady(false);map.current=null;m.remove();};
 },[]);
 useEffect(()=>{if(!ready||!map.current)return;const m=map.current;(m.getSource('pins') as GeoJSONSource).setData({type:'FeatureCollection',features:items.map(i=>({type:'Feature',geometry:{type:'Point',coordinates:i.kind==='truck'?i.position:i.pickup},properties:{id:i.id,kind:i.kind}}))});},[items,ready]);
 useEffect(()=>{
  if(!ready||!map.current)return;const m=map.current;
  (m.getSource('route') as GeoJSONSource).setData({type:'FeatureCollection',features:selected?[{type:'Feature',geometry:{type:'LineString',coordinates:selected.route},properties:{}}]:[]});
  if(selected){m.setPaintProperty('route-line','line-dasharray',selected.route_kind==='road'?[1,0]:[2,1]);const bounds=new maplibregl.LngLatBounds();selected.route.forEach(p=>bounds.extend(p));const mobile=window.innerWidth<760;m.fitBounds(bounds,{padding:mobile?{top:100,right:36,bottom:310,left:36}:{top:120,right:90,bottom:130,left:440},maxZoom:10,duration:700});}
 },[selected?.id,selected?.route,ready]);
 useEffect(()=>{if(ready&&map.current)map.current.setPaintProperty('basemap','raster-brightness-max',dark ? 0.38 : 1);},[dark,ready]);
 const locate=()=>{if(!navigator.geolocation){setMessage('Bu qurilmada GPS mavjud emas.');return;}navigator.geolocation.getCurrentPosition(p=>{map.current?.flyTo({center:[p.coords.longitude,p.coords.latitude],zoom:12});setMessage('');},()=>setMessage('Joylashuv ruxsati berilmadi yoki GPS topilmadi.'),{timeout:15000,enableHighAccuracy:true});};
 return <div className="map-area"><div ref={root} className="map-canvas" aria-label="O‘zbekiston logistika xaritasi"/>
  <div className="map-controls"><button aria-label="Xaritani yaqinlashtirish" onClick={()=>map.current?.zoomIn()}><Plus size={20}/></button><button aria-label="Xaritani uzoqlashtirish" onClick={()=>map.current?.zoomOut()}><Minus size={20}/></button><span/><button aria-label="Mening joylashuvim" onClick={locate}><LocateFixed size={20}/></button><button aria-label="O‘zbekistonni ko‘rsatish" onClick={()=>map.current?.flyTo({center:[66.8,40.7],zoom:6})}><Layers size={20}/></button></div>
  {message&&<div className="map-warning" role="status"><MapPin size={16}/><span>{message}</span><button aria-label="Xabarni yopish" onClick={()=>setMessage('')}>×</button></div>}
  <div className="map-legend"><span><i className="dot green"/>Mashina</span><span><i className="dot orange"/>Yuk</span><span className="route-legend">- - Marshrut</span></div>
 </div>;
}
