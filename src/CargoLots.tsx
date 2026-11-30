import { lotPeak, type CargoLot, type Stop } from './domain';

export default function CargoLots({lots,stops,onChange}:{lots:CargoLot[];stops:Stop[];onChange:(lots:CargoLot[])=>void}){
 const update=(index:number,patch:Partial<CargoLot>)=>onChange(lots.map((lot,i)=>i===index?{...lot,...patch}:lot));
 const peak=lotPeak(lots,stops.length);
 return <section className="cargo-lots" aria-label="Yuk partiyalari">
  <p>Har bir partiyaning ortish va tushirish bekatini belgilang. Barcha partiyalar bitta transport bilan kelishiladi.</p>
  {lots.map((lot,index)=><fieldset key={index} className="cargo-lot">
   <legend>{index+1}-partiya</legend>
   <label className="field"><span>Partiya nomi</span><input required minLength={2} maxLength={120} value={lot.title} onChange={e=>update(index,{title:e.target.value})}/></label>
   <div className="form-grid">{(['pickup_stop','dropoff_stop'] as const).map(key=><label className="field" key={key}><span>{key==='pickup_stop'?'Ortish bekati':'Tushirish bekati'}</span><select value={lot[key]} onChange={e=>update(index,{[key]:Number(e.target.value)})}>
    <option value={-1} disabled>Bekatni qayta tanlang</option>
    {stops.map((stop,i)=><option key={i} value={i} disabled={key==='pickup_stop'?i===stops.length-1:i<=lot.pickup_stop}>{i+1}. {stop.label}</option>)}
   </select></label>)}</div>
   {(lot.pickup_stop<0||lot.dropoff_stop<0||lot.dropoff_stop<=lot.pickup_stop||lot.dropoff_stop>=stops.length)&&<p className="form-error" role="alert">Ortish va undan keyingi tushirish bekatini qayta tanlang. Partiya ma’lumotlari saqlangan.</p>}
   <div className="form-grid three">{([['weight','Vazn, tonna',100],['volume','Hajm, m³',300],['length','Uzunlik, m',30]] as const).map(([key,label,max])=><label className="field" key={key}><span>{label}</span><input type="number" required min={.01} max={max} step={.01} value={lot[key]||''} onChange={e=>update(index,{[key]:Number(e.target.value)})}/></label>)}</div>
   {lots.length>1&&<button type="button" className="text-button danger" onClick={()=>onChange(lots.filter((_,i)=>i!==index))}>Partiyani olib tashlash</button>}
  </fieldset>)}
  <button type="button" className="secondary" disabled={lots.length>=24} onClick={()=>onChange([...lots,{title:'Yangi partiya',pickup_stop:0,dropoff_stop:stops.length-1,weight:1,volume:1,length:1}])}>+ Yuk partiyasi</button>
  <p className="notice">Yo‘lning eng band segmenti uchun: {peak.weight.toFixed(2)} t · {peak.volume.toFixed(2)} m³ · {peak.length.toFixed(2)} m.</p>
 </section>;
}
