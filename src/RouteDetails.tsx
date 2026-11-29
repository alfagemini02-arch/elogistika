import { listingLots, listingStops, type Listing } from './domain';

export default function RouteDetails({item}:{item:Listing}){
 const stops=listingStops(item);
 return <section className="route-details" aria-label="Bekatlar va yuk partiyalari">
  <h3 className="subheading">Marshrut bekatlari</h3>
  <ol>{stops.map((stop,index)=><li key={index}><strong>{stop.label}</strong>{stop.note&&<p>{stop.note}</p>}</li>)}</ol>
  {item.kind==='cargo'&&<><h3 className="subheading">Yuk partiyalari</h3>{listingLots(item).map((lot,index)=><div className="lot-detail" key={index}>
   <strong>{lot.title}</strong><p>{stops[lot.pickup_stop]?.label} → {stops[lot.dropoff_stop]?.label}</p>
   <small>{lot.weight} t · {lot.volume} m³ · {lot.length} m</small>
  </div>)}</>}
 </section>;
}
