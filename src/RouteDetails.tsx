import { Clock3, Package } from 'lucide-react';
import { listingLots, listingStops, prettyDate, type Listing } from './domain';

export default function RouteDetails({item}:{item:Listing}){
 const stops=listingStops(item);
 return <section className="route-details" aria-label="Bekatlar va yuk partiyalari">
  <h3 className="subheading">Marshrut bekatlari</h3>
  <ol>{stops.map((stop,index)=><li key={index}><strong>{stop.label}</strong>{stop.note&&<p>{stop.note}</p>}</li>)}</ol>
  {item.handling&&<div className="listing-handling">
   {item.handling.pickup_until&&<p><Clock3 size={15}/> Ortish · {prettyDate(item.departure)} – {prettyDate(item.handling.pickup_until)}</p>}
   {(item.handling.drop_from||item.handling.drop_until)&&<p><Clock3 size={15}/> Tushirish · {item.handling.drop_from&&prettyDate(item.handling.drop_from)}{item.handling.drop_until&&' – '+prettyDate(item.handling.drop_until)}</p>}
   {item.handling.pallets&&<p><Package size={15}/> {item.handling.pallets} ta pallet{item.handling.item_size?' · '+item.handling.item_size:''}</p>}
   {!item.handling.pallets&&item.handling.item_size&&<p><Package size={15}/> {item.handling.item_size}</p>}
   {item.handling.forklift&&<p>Yuk ko‘targich kerak</p>}
   {item.handling.stackable&&<p>Ustma-ust joylash mumkin</p>}
   {item.handling.flexible_payment&&<p>Boshqa to‘lov shakli ham mumkin</p>}
  </div>}
  {item.kind==='cargo'&&<><h3 className="subheading">Yuk partiyalari</h3>{listingLots(item).map((lot,index)=><div className="lot-detail" key={index}>
   <strong>{lot.title}</strong><p>{stops[lot.pickup_stop]?.label} → {stops[lot.dropoff_stop]?.label}</p>
   <small>{lot.weight} t · {lot.volume} m³ · {lot.length} m</small>
  </div>)}</>}
 </section>;
}
