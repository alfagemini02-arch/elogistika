import { z } from 'zod';
export const roles = { driver: 'Haydovchi', shipper: 'Yuk egasi', dispatcher: 'Dispetcher' };
export const bodies = { tent: 'Tent', ref: 'Refrijerator', bort: 'Bortovoy', van: 'Yopiq kuzov', manipulator: 'Manipulyator' };
export const vehicles = { labo: 'Damas / Labo', porter: 'Porter / Gazel', isuzu: 'Isuzu', man: 'KamAZ / MAN', fura: 'Fura' };
export const payments = { cash: 'Naqd', card: 'Karta (P2P)', bank_vat: 'O‘tkazma · QQS', bank: 'O‘tkazma · QQSsiz' };
export const states: Record<string,string> = { active: 'Faol', closed: 'Yopilgan', booked: 'Band', pending: 'Javob kutilmoqda', accepted: 'Tasdiqlangan', loaded: 'Yo‘lda', delivered: 'Yetkazildi', cancelled: 'Bekor qilingan' };
export type Point = [number, number];
export type Stop = { label:string; point:Point; note:string; confirmed?:boolean; receiver?:string; receiver_phone?:string; hours?:string };
export type RouteGuide = { point:Point; segment:number };
export type CargoLot = { title:string; pickup_stop:number; dropoff_stop:number; weight:number; volume:number; length:number };
export const cities: Record<string, Point> = { Toshkent: [69.2401,41.2995], Samarqand: [66.9597,39.6542], Buxoro: [64.4286,39.7681], Jizzax: [67.8422,40.1158], Guliston: [68.7842,40.4897], "Qo'qon": [70.9428,40.5286], 'Qo‘qon':[70.9428,40.5286], "Farg'ona": [71.7864,40.3864], 'Farg‘ona':[71.7864,40.3864], Andijon: [72.3442,40.7821], Namangan: [71.6726,40.9983], Navoiy: [65.3792,40.1039], Qarshi: [65.7887,38.8606], Termiz: [67.2783,37.2242], Urganch: [60.6312,41.5506], Nukus: [59.6103,42.4619], Angren: [70.1436,41.0167], Moskva:[37.6173,55.7558], 'Sankt-Peterburg':[30.3351,59.9343], Samara:[50.1002,53.1959], Rostov:[39.7015,47.2357], Krasnodar:[38.9753,45.0355], Novosibirsk:[82.9204,55.0302], Istanbul:[28.9784,41.0082], Varshava:[21.0122,52.2297] };
const coordinateSuffix=/\s*(?:[·•|—–-]\s*)?-?\d{1,3}(?:\.\d+)?\s*[,;]\s*-?\d{1,3}(?:\.\d+)?\s*$/u;
export function mapLocationLabel(point:Point){
  const nearest=Object.entries(cities).map(([name,p])=>({name,km:distance(p,point)})).sort((a,b)=>a.km-b.km)[0];
  if(!nearest)return 'Xaritada belgilangan manzil';
  if(nearest.km<15)return nearest.name;
  if(nearest.km<80)return `${nearest.name} atrofi`;
  return 'Xaritada belgilangan manzil';
}
function withoutCoordinates(label:string){return String(label||'').replace(/\s*(?:[|\-–—]\s*)?-?\d{1,3}(?:\.\d+)?\s*[,;]\s*-?\d{1,3}(?:\.\d+)?\s*$/u,'').trim().replace(/[|\-–—]+$/u,'').trim();}
export function displayLocationLabel(label:string,point:Point){
  const cleaned=String(label||'').replace(coordinateSuffix,'').trim().replace(/[·•|—–-]+$/u,'').trim();
  const safe=withoutCoordinates(cleaned);
  return safe&&safe.toLocaleLowerCase()!=='xaritada belgilangan joy'?safe:mapLocationLabel(point);
}
export type User = { id: string; name: string; role: keyof typeof roles; phone: string; phone_verified: boolean; onboarding_complete: boolean; has_password: boolean; verified: boolean; admin: boolean; telegram_id?: string; telegram_username?: string; tracking_trip?: string | null };
export type Listing = {
  photos?:string[]; revision?:number;
  completed_trips?:number;
  phone_verified?:boolean;
  handling?: Handling;
  private_handling?: PrivateHandling;
  stops?: Stop[];
  route_guides?: RouteGuide[];
  cargo_lots?: CargoLot[];
  id: string; owner_id: string; kind: 'cargo' | 'truck'; title: string; origin: string; destination: string;
  pickup: Point; dropoff: Point; position: Point; route: Point[]; route_kind: 'road' | 'approximate'; distance_km: number;
  weight: number; volume: number; length: number; free_weight: number; free_volume: number; free_length: number;
  body: keyof typeof bodies; vehicle: keyof typeof vehicles; payment: keyof typeof payments; price: number;
  payment_term: string; departure: string; expires_at: string; created_at: string; gps_at?: string;
  dogruz: boolean; urgent: boolean; status: string; description: string; owner_name: string; owner_role: keyof typeof roles;
  verified: boolean; rating?: number; phone?: string; plate: string; loading: 'rear' | 'side' | 'top'; temp_min?: number | null; temp_max?: number | null;
  price_currency?: 'UZS'|'USD'|'EUR'|'RUB'|'KZT'; price_label?: string; vehicle_count?: number;
  weight_scope?: 'total'|'per_vehicle'; requirements?: Record<string,unknown>; source_text?: string;
  heading?:number; tracking_status?:'market'|'trip';
};
export type Booking = { id: string; cargo_id: string; truck_id: string; requester_id: string; cargo_owner: string; truck_owner: string; status: string; cargo_title: string; origin: string; destination: string; price: number; truck_title: string; created_at: string; reviewed?: boolean; cargo_lot_count?:number; quote?:TripQuote|null; amendment?:TripQuote|null; cancellation_reason?:string|null };
// International freight routes commonly span Europe, Russia, Central Asia and
// China. Keep coordinates within this operating region while allowing the real
// routes used by dispatchers instead of limiting points to Uzbekistan only.
export const pointSchema = z.tuple([z.number().min(-15).max(145), z.number().min(15).max(76)]);
export const stopSchema = z.object({label:z.string().trim().min(2).max(100),point:pointSchema,note:z.string().trim().max(300).default(''),confirmed:z.boolean().optional(),receiver:z.string().max(80).optional(),receiver_phone:z.string().max(30).optional(),hours:z.string().max(100).optional()});
export const routeGuideSchema = z.object({point:pointSchema,segment:z.number().int().min(0).max(10)});
export const cargoLotSchema = z.object({
  title:z.string().trim().min(2).max(120),pickup_stop:z.number().int().min(0).max(11),dropoff_stop:z.number().int().min(1).max(11),
  weight:z.number().positive().max(100),volume:z.number().positive().max(300),length:z.number().positive().max(30)
});
export function lotPeak(lots:CargoLot[],stopCount:number){
  const peak={weight:0,volume:0,length:0};
  for(let segment=0;segment<stopCount-1;segment++){
    const load=lots.filter(l=>l.pickup_stop<=segment&&l.dropoff_stop>segment);
    for(const key of ['weight','volume','length'] as const)peak[key]=Math.max(peak[key],load.reduce((sum,l)=>sum+l[key],0));
  }
  return peak;
}
export function listingStops(value:Pick<Listing,'stops'|'origin'|'destination'|'pickup'|'dropoff'>):Stop[]{
  return value.stops?.length?value.stops:[{label:value.origin,point:value.pickup,note:''},{label:value.destination,point:value.dropoff,note:''}];
}
export function routePointsFromStops(stops:Stop[],guides:RouteGuide[]=[]):Point[]{
  const points:Point[]=[];
  for(let segment=0;segment<stops.length-1;segment++){
    points.push(stops[segment].point);
    for(const guide of guides)if(guide.segment===segment)points.push(guide.point);
  }
  if(stops.length)points.push(stops.at(-1)!.point);
  return points;
}
// Insert a shaping point where it adds the least geographic distance within
// its stop pair. Keep existing guide order and never reorder loading stops.
// This chooses waypoint order only; OSRM still computes the actual road.
export function insertRouteGuide(stops:Stop[],guides:RouteGuide[],guide:RouteGuide):RouteGuide[]{
  const start=stops[guide.segment],finish=stops[guide.segment+1];
  if(!start||!finish)return guides;
  const same=guides.filter(item=>item.segment===guide.segment);
  const points=[start.point,...same.map(item=>item.point),finish.point];
  let slot=0,best=Infinity;
  for(let index=0;index<points.length-1;index++){
    const extra=distance(points[index],guide.point)+distance(guide.point,points[index+1])-distance(points[index],points[index+1]);
    if(extra<best){best=extra;slot=index;}
  }
  const ordered=[...same.slice(0,slot),guide,...same.slice(slot)];
  return [...guides.filter(item=>item.segment<guide.segment),...ordered,...guides.filter(item=>item.segment>guide.segment)];
}
// Explicit repair for previously saved click-order guides. No network calls.
export function reorderRouteGuides(stops:Stop[],guides:RouteGuide[]):RouteGuide[]{
  return guides.reduce<RouteGuide[]>((ordered,guide)=>insertRouteGuide(stops,ordered,guide),[]);
}
export function drawnRoute(points:Point[]){
  const route=points.filter((point,index)=>index===0||distance(points[index-1],point)>.001);
  const distance_km=Math.round(route.slice(1).reduce((sum,point,index)=>sum+distance(route[index],point),0)*10)/10;
  return {route,route_kind:'approximate' as const,distance_km};
}
export function listingRoutePoints(value:Pick<Listing,'stops'|'route_guides'|'origin'|'destination'|'pickup'|'dropoff'>):Point[]{
  return routePointsFromStops(listingStops(value),value.route_guides||[]);
}
export function listingLots(value:Pick<Listing,'cargo_lots'|'stops'|'title'|'weight'|'volume'|'length'>):CargoLot[]{
  return value.cargo_lots?.length?value.cargo_lots:[{title:value.title,pickup_stop:0,dropoff_stop:(value.stops?.length||2)-1,weight:value.weight,volume:value.volume,length:value.length}];
}
export const listingSchema = z.object({
  stops:z.array(stopSchema).min(2).max(12).optional(),
  route_guides:z.array(routeGuideSchema).max(20).optional(),
  route_geometry:z.array(pointSchema).min(2).max(30000).optional(),
  cargo_lots:z.array(cargoLotSchema).min(1).max(24).optional(),
  id: z.uuid(), kind: z.enum(['cargo','truck']), title: z.string().trim().min(3).max(120),
  origin: z.string().trim().min(2).max(100), destination: z.string().trim().min(2).max(100), pickup: pointSchema, dropoff: pointSchema,
  weight: z.number().positive().max(100), volume: z.number().min(0).max(300), length: z.number().min(0).max(30),
  body: z.enum(['tent','ref','bort','van','manipulator']), vehicle: z.enum(['labo','porter','isuzu','man','fura']),
  payment: z.enum(['cash','card','bank_vat','bank']), price: z.number().int().min(0).max(1_000_000_000),
  price_currency:z.enum(['UZS','USD','EUR','RUB','KZT']).default('UZS'),price_label:z.string().trim().max(80).default(''),
  vehicle_count:z.number().int().min(1).max(100).default(1),weight_scope:z.enum(['total','per_vehicle']).default('total'),
  requirements:z.record(z.string(),z.unknown()).default({}),source_text:z.string().trim().max(6000).default(''),
  payment_term: z.string().trim().min(2).max(120), departure: z.iso.datetime({ offset: true }),
  dogruz: z.boolean(), urgent: z.boolean(), description: z.string().trim().max(1500), plate: z.string().trim().max(20),
  loading: z.enum(['rear','side','top']), temp_min: z.number().min(-40).max(40).nullable(), temp_max: z.number().min(-40).max(40).nullable()
}).superRefine((v, ctx) => {
  const stops=listingStops(v);
  if(distance(stops[0].point,v.pickup)>.001||distance(stops[stops.length-1].point,v.dropoff)>.001||stops[0].label!==v.origin||stops[stops.length-1].label!==v.destination)
    ctx.addIssue({code:'custom',path:['stops'],message:'Birinchi va oxirgi bekat e’lon manzillari bilan mos bo‘lsin.'});
  stops.slice(1).forEach((stop,index)=>{if(distance(stops[index].point,stop.point)<.05)ctx.addIssue({code:'custom',path:['stops',index+1],message:'Ketma-ket bekatlar kamida 50 metr farq qilsin.'});});
  (v.route_guides||[]).forEach((guide,index)=>{if(guide.segment>=stops.length-1)ctx.addIssue({code:'custom',path:['route_guides',index],message:'Yo‘lni burish nuqtasi mavjud bekatlar oralig‘ida bo‘lsin.'});});
  const routePoints=listingRoutePoints(v);routePoints.slice(1).forEach((point,index)=>{if(distance(routePoints[index],point)<.05)ctx.addIssue({code:'custom',path:['route_guides'],message:'Marshrut nuqtalari kamida 50 metr farq qilsin.'});});
  if(v.kind==='truck'&&v.cargo_lots)ctx.addIssue({code:'custom',path:['cargo_lots'],message:'Yuk partiyalari faqat yuk e’lonida kiritiladi.'});
  if(v.cargo_lots){
    v.cargo_lots.forEach((lot,index)=>{if(lot.pickup_stop>=lot.dropoff_stop||lot.dropoff_stop>=stops.length)ctx.addIssue({code:'custom',path:['cargo_lots',index],message:'Tushirish bekati ortish bekatidan keyin bo‘lsin.'});});
    const peak=lotPeak(v.cargo_lots,stops.length);
    for(const key of ['weight','volume','length'] as const)if(Math.abs(v[key]-peak[key])>.000001)ctx.addIssue({code:'custom',path:[key],message:'Sig‘im yuk partiyalarining segment bo‘yicha eng katta yig‘indisiga teng bo‘lsin.'});
  }
  if (distance(v.pickup,v.dropoff)<1) ctx.addIssue({code:'custom',message:'Jo‘nash va manzil kamida 1 km farq qilsin.'});
  if (v.temp_min != null && v.temp_max != null && v.temp_min>v.temp_max) ctx.addIssue({code:'custom',message:'Harorat oralig‘i noto‘g‘ri.'});
  if (v.body==='ref' && (v.temp_min==null || v.temp_max==null)) ctx.addIssue({code:'custom',message:'Sovutkich uchun harorat oralig‘ini kiriting.'});
});
export type ListingInput = z.infer<typeof listingSchema>;
const timestamp=z.iso.datetime({offset:true});
export const handlingSchema=z.object({
 pickup_until:timestamp.optional(),drop_from:timestamp.optional(),drop_until:timestamp.optional(),
 pallets:z.number().int().min(1).max(1000).optional(),
 item_size:z.string().trim().max(80).optional(),
 stackable:z.boolean().optional(),forklift:z.boolean().optional(),
 flexible_payment:z.boolean().optional(),flexible_loading:z.boolean().optional()
}).refine(x=>!x.drop_from||!x.drop_until||Date.parse(x.drop_from)<=Date.parse(x.drop_until),{
 message:'Tushirish vaqtining oxiri boshlanishidan oldin bo‘lmasin.',path:['drop_until']
});
export const privateHandlingSchema=z.object({
 pickup_note:z.string().trim().max(280).optional(),drop_note:z.string().trim().max(280).optional(),
 receiver:z.string().trim().max(80).optional(),receiver_phone:z.string().trim().regex(/^\+[0-9]{7,15}$/).optional()
});
export const quoteSchema=z.object({
 price:z.number().int().min(1).max(1_000_000_000),
 payment:z.enum(['cash','card','bank_vat','bank']),
 payment_term:z.string().trim().min(2).max(120),
 pickup_from:timestamp,pickup_until:timestamp,
 note:z.string().trim().max(300).default('')
}).refine(x=>Date.parse(x.pickup_from)<=Date.parse(x.pickup_until),{
 message:'Ortish vaqti to‘g‘ri ketma-ketlikda bo‘lsin.',path:['pickup_until']
});
export const vehiclePresetSchema=z.object({
 title:z.string().trim().min(3).max(100),weight:z.number().positive().max(100),
 volume:z.number().positive().max(300),length:z.number().positive().max(30),
 body:z.enum(['tent','ref','bort','van','manipulator']),vehicle:z.enum(['labo','porter','isuzu','man','fura']),
 loading:z.enum(['rear','side','top']),plate:z.string().trim().max(20)
});
export const routeAlertSchema=z.object({
 kind:z.enum(['cargo','truck']),from:z.string().trim().max(100),to:z.string().trim().max(100)
}).refine(x=>!!(x.from||x.to),'Kamida bitta shaharni tanlang.');
export const preferencesSchema=z.object({
 vehicle:vehiclePresetSchema.nullable().optional(),route_alert:routeAlertSchema.nullable().optional(),
 notify_trips:z.boolean().optional()
});
export const tripUpdateKinds={
 at_pickup:'Ortishga yetib keldi',late:'Kechikish haqida xabar',at_dropoff:'Tushirishga yetib keldi',
 handed_over:'Yuk topshirildi',partial:'Qisman qabul qilindi',damaged:'Shikast qayd etildi',
 recipient_absent:'Qabul qiluvchi joyida yo‘q',message:'Xabar',payment_received:'To‘lov olingani qayd etildi'
} as const;
export type TripUpdateKind=keyof typeof tripUpdateKinds;
export type TripUpdate={id:string;actor_id:string;kind:TripUpdateKind;note:string;photo_attached:boolean;created_at:string};
export type Handling=z.infer<typeof handlingSchema>;
export type PrivateHandling=z.infer<typeof privateHandlingSchema>;
export type QuoteInput=z.infer<typeof quoteSchema>;
export type TripQuote=QuoteInput&{by:string;revision:number;expires_at:string};
export type VehiclePreset=z.infer<typeof vehiclePresetSchema>;
export type Preferences=z.infer<typeof preferencesSchema>;
export type TripCard={
 pickup:Point;dropoff:Point;private_handling:PrivateHandling;
 partner_id?:string;partner_name:string;partner_phone:string;partner_phone_verified:boolean;partner_verified:boolean;partner_completed:number;
 gps_at?:string|null;updates:TripUpdate[];
};
export const profileSchema = z.object({name:z.string().trim().min(2).max(80),role:z.enum(['driver','shipper','dispatcher'])});
export function distance(a:Point,b:Point) { const rad=Math.PI/180; const x=(b[1]-a[1])*rad,y=(b[0]-a[0])*rad; const h=Math.sin(x/2)**2+Math.cos(a[1]*rad)*Math.cos(b[1]*rad)*Math.sin(y/2)**2; return 6371*2*Math.asin(Math.min(1,Math.sqrt(h))); }
export function project(p:Point,route:Point[]) {
  let total=0,best=Infinity,along=0; const lengths=route.slice(1).map((b,i)=>distance(route[i],b)); const full=lengths.reduce((a,b)=>a+b,0);
  for(let i=0;i<route.length-1;i++){const a=route[i],b=route[i+1],c=Math.cos(p[1]*Math.PI/180);const dx=(b[0]-a[0])*c,dy=b[1]-a[1];const t=Math.max(0,Math.min(1,(((p[0]-a[0])*c*dx)+(p[1]-a[1])*dy)/(dx*dx+dy*dy||1)));const d=distance(p,[a[0]+(b[0]-a[0])*t,a[1]+dy*t]);if(d<best){best=d;along=total+lengths[i]*t;}total+=lengths[i];}
  return {offset:best,fraction:full?along/full:0};
}
export function matchCargo(truck:Listing,cargo:Listing,radius=15,segmentCapacityChecked=false) {
  if(truck.kind!=='truck'||cargo.kind!=='cargo'||cargo.status!=='active'||truck.status!=='active'||truck.owner_id===cargo.owner_id) return null;
  if(new Date(cargo.expires_at).getTime()<Date.now()||new Date(truck.expires_at).getTime()<Date.now())return null;
  if(cargo.weight>(segmentCapacityChecked?truck.weight:truck.free_weight)||(cargo.volume>0&&cargo.volume>(segmentCapacityChecked?truck.volume:truck.free_volume))||(cargo.length>0&&cargo.length>(segmentCapacityChecked?truck.length:truck.free_length))||cargo.body!==truck.body)return null;
  if(cargo.loading!==truck.loading&&!cargo.handling?.flexible_loading)return null;
  if(cargo.payment!==truck.payment&&!cargo.handling?.flexible_payment&&!truck.handling?.flexible_payment)return null;
  if(cargo.body==='ref'&&(truck.temp_min==null||truck.temp_max==null||cargo.temp_min==null||cargo.temp_max==null||truck.temp_min>cargo.temp_min||truck.temp_max<cargo.temp_max)) return null;
  const cargoStart=Date.parse(cargo.departure),truckStart=Date.parse(truck.departure);
  const cargoEnd=cargo.handling?.pickup_until?Date.parse(cargo.handling.pickup_until):cargoStart+24*3600000;
  const truckEnd=truck.handling?.pickup_until?Date.parse(truck.handling.pickup_until):truckStart+24*3600000;
  if(cargoStart>truckEnd||truckStart>cargoEnd)return null;
  const projected=listingStops(cargo).map(stop=>project(stop.point,truck.route)),now=project(truck.position,truck.route);
  if(projected.some((p,index)=>p.offset>radius||(index>0&&p.fraction<=projected[index-1].fraction))||projected[0].fraction<now.fraction-0.02)return null;
  return {cargo,detour:Math.round(projected.reduce((sum,p)=>sum+p.offset,0)*20)/10,approximate:true};
}
export const money=(n:number)=>new Intl.NumberFormat('uz-UZ').format(n);
export const prettyDate=(s:string)=>new Intl.DateTimeFormat('uz-UZ',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Tashkent'}).format(new Date(s));
