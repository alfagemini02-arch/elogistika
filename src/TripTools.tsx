import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowRight, Bell, Camera, Check, ChevronDown, Clock3, FileCheck2, MapPin, MessageSquare, Phone, Route, Send, ShieldCheck, Truck, Wallet } from 'lucide-react';
import { TripLedger } from './WorkspaceTools';
import { api, ApiError, queueAction } from './client';
import {
 bodies,cities,listingRoutePoints,listingStops,money,payments,prettyDate,project,states,tripUpdateKinds,vehicles,
 type Booking,type Handling,type Listing,type Preferences,type PrivateHandling,type QuoteInput,type TripCard,type TripUpdateKind,type User
} from './domain';
import { localDateInput } from './listingDraft';
import type { RoadRoute } from './roadRoute';

const text=(form:FormData,name:string)=>String(form.get(name)||'').trim();
function localTime(value?:string){return value?localDateInput(new Date(value)):'';}
export function inputTime(value:string){
 const time=Date.parse(value);
 if(!Number.isFinite(time))throw new Error('Sana va vaqtni to‘liq kiriting.');
 return new Date(time).toISOString();
}
function Label({title,children}:{title:string;children:ReactNode}){
 return <label className="field"><span>{title}</span>{children}</label>;
}
function ErrorNotice({error}:{error:string}){return error?<p className="form-error" role="alert">{error}</p>:null;}

export function readQuote(form:FormData):QuoteInput{
 return {
  price:Number(form.get('quote_price')),payment:text(form,'quote_payment') as QuoteInput['payment'],
  payment_term:text(form,'quote_term'),pickup_from:inputTime(text(form,'quote_from')),
  pickup_until:inputTime(text(form,'quote_until')),note:text(form,'quote_note')
 };
}
export function QuoteFields({preset,listing}:{preset?:QuoteInput|null;listing?:Listing}){
 const now=Date.now(),start=Math.max(now+15*60000,listing?Date.parse(listing.departure)||now:now);
 const end=listing?.handling?.pickup_until?Math.max(start,Date.parse(listing.handling.pickup_until)):start+60*60000;
 return <div className="quote-fields">
  <div className="form-grid">
   <Label title="Taklif summasi, so‘m"><input name="quote_price" type="number" min={1} max={1_000_000_000} step={1} required inputMode="numeric" defaultValue={preset?.price||listing?.price||''}/></Label>
   <Label title="To‘lov shakli"><select name="quote_payment" defaultValue={preset?.payment||listing?.payment||'cash'}>{Object.entries(payments).map(([key,value])=><option key={key} value={key}>{value}</option>)}</select></Label>
  </div>
  <div className="form-grid">
   <Label title="Ortish boshlanishi"><input type="datetime-local" name="quote_from" defaultValue={localTime(preset?.pickup_from)||localDateInput(new Date(start))} required/></Label>
   <Label title="Ortish oynasining oxiri"><input type="datetime-local" name="quote_until" defaultValue={localTime(preset?.pickup_until)||localDateInput(new Date(end))} required/></Label>
  </div>
  <Label title="To‘lov muddati"><input name="quote_term" defaultValue={preset?.payment_term||listing?.payment_term||'Yuk tushirilganda'} minLength={2} maxLength={120} required/></Label>
  <Label title="Izoh (ixtiyoriy)"><input name="quote_note" defaultValue={preset?.note||''} maxLength={300} placeholder="Masalan, ortishdagi kutish narxga kiradi"/></Label>
 </div>;
}

const photoKinds:TripUpdateKind[]=['handed_over','partial','damaged','recipient_absent'];
export async function proofImage(form:FormData){
 const file=form.get('photo');
 if(!(file instanceof File)||!file.size)return undefined;
 if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>10*1024*1024)
  throw new Error('JPEG, PNG yoki WebP tanlang. Asl rasm 10 MB dan oshmasin.');
 if(typeof createImageBitmap==='function'){
  let image:ImageBitmap|undefined;
  try{
   image=await createImageBitmap(file);
   const scale=Math.min(1,960/Math.max(image.width,image.height)),canvas=document.createElement('canvas');
   canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
   const context=canvas.getContext('2d');
   if(context){
    context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0,canvas.width,canvas.height);
    for(const quality of [.8,.62,.45]){
     const data=canvas.toDataURL('image/jpeg',quality);
     if(data.startsWith('data:image/jpeg;')&&data.length<349500)return data;
    }
   }
  }catch{}finally{image?.close();}
 }
 if(file.size>256*1024)throw new Error('Rasm siqilmadi. Hajmi 256 KB gacha bo‘lgan rasm tanlang.');
 return await new Promise<string>((resolve,reject)=>{
  const reader=new FileReader();
  reader.onload=()=>resolve(String(reader.result));
  reader.onerror=()=>reject(new Error('Rasmni o‘qib bo‘lmadi.'));
  reader.readAsDataURL(file);
 });
}

export function readTripCache(userId:string,id:string){
 try{
  const raw=sessionStorage.getItem('elogistika-trip:'+userId+':'+id);
  if(!raw)return null;
  const entry=JSON.parse(raw) as {at:number;card:TripCard};
  return Date.now()-entry.at<24*3600000?entry.card:null;
 }catch{return null;}
}

type DispatchProps={
 booking:Booking;user:User;openInitially?:boolean;onReload:()=>void;onMessage:(s:string)=>void;
 review?:ReactNode;onTrack:(id:string|null)=>Promise<void>;trackingBusy:boolean;
};
export function DispatchCard({booking:b,user,openInitially=false,onReload,onMessage,review,onTrack,trackingBusy}:DispatchProps){
 const [open,setOpen]=useState(openInitially);
 const [card,setCard]=useState<TripCard|null>(()=>readTripCache(user.id,b.id));
 const [stage,setStage]=useState<'quote'|'update'|'cancel'|'code'|null>(null),[kind,setKind]=useState<TripUpdateKind>('message');
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(false),[stale,setStale]=useState(!navigator.onLine),[reload,refresh]=useState(0);
 const [photo,setPhoto]=useState<{id:string;src:string}|null>(null),[position,setPosition]=useState<{at:string;point:[number,number]}|null>(null);
 const [issued,setIssued]=useState<{code:string;expiresAt:string}|null>(null);
 const running=useRef(false),root=useRef<HTMLElement>(null);
 const driver=b.truck_owner===user.id,cargoOwner=b.cargo_owner===user.id;
 const quote=b.status==='accepted'&&b.amendment?b.amendment:b.quote;
 const active=['accepted','loaded'].includes(b.status);
 const responseNeeded=b.status==='pending'&&(b.quote?.by||b.requester_id)!==user.id;
 const expired=!!quote&&Math.min(Date.parse(quote.expires_at),Date.parse(quote.pickup_until))<=Date.now();
 const history=card?.updates||[];
 const has=(event:TripUpdateKind)=>history.some(x=>x.kind===event);
 const step=b.status==='delivered'?4:b.status==='loaded'?3:b.status==='accepted'?2:b.status==='pending'?1:0;
 const canPropose=b.status==='accepted'||b.status==='pending'&&(responseNeeded||expired);

 useEffect(()=>{
  if(openInitially){setOpen(true);root.current?.scrollIntoView({block:'nearest'});}
 },[openInitially]);
 useEffect(()=>{
  if(!open)return;
  const sync=()=>refresh(n=>n+1);
  const tick=()=>{if(document.visibilityState==='visible'&&navigator.onLine)sync();};
   const timer=setInterval(tick,10000);document.addEventListener('visibilitychange',tick);window.addEventListener('online',tick);
   window.addEventListener('dispatch-synced',sync);
  return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',tick);window.removeEventListener('online',tick);window.removeEventListener('dispatch-synced',sync);};
 },[open]);
 useEffect(()=>{
  if(!open)return;
  const control=new AbortController();
  setLoading(true);
  void api<{card:TripCard}>('trip-card','GET',undefined,{id:b.id},control.signal).then(({card:detail})=>{
   if(control.signal.aborted)return;
   setCard(detail);setStale(false);
   // Keep contact details only while this tab is signed in.
   try{sessionStorage.setItem('elogistika-trip:'+user.id+':'+b.id,JSON.stringify({card:detail,at:Date.now()}));}catch{}
  }).catch(()=>{if(!control.signal.aborted)setStale(true);}).finally(()=>{if(!control.signal.aborted)setLoading(false);});
  return()=>control.abort();
 },[open,b.id,b.status,b.quote?.revision,b.amendment?.revision,user.id,reload]);

 function sync(message:string){
  setStage(null);refresh(n=>n+1);onReload();onMessage(message);
 }
 async function perform(work:()=>Promise<void>){
  if(running.current)return;
  running.current=true;setBusy(true);setError('');
  try{await work();}catch(e){setError((e as Error).message);}
  finally{running.current=false;setBusy(false);}
 }
 async function transition(status:string,reason=''){
  const payload={id:b.id,status,reason,revision:b.quote?.revision??0,event_id:crypto.randomUUID()};
  try{
   if(!navigator.onLine)throw new Error('offline');
   await api('bookings','PATCH',payload);sync('Reys holati yangilandi.');
  }catch(e){
   if(e instanceof ApiError)throw e;
   await queueAction(user.id,'bookings',payload);
   onMessage('Amal oflayn navbatga saqlandi. Aloqa tiklangach yuboriladi.');
  }
 }
 async function propose(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const form=new FormData(e.currentTarget);
  await perform(async()=>{
   await api('booking-terms','PATCH',{id:b.id,revision:quote?.revision??0,mode:'propose',terms:readQuote(form)});
   sync('Yangi shartlar yuborildi.');
  });
 }
 async function submitUpdate(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const form=new FormData(e.currentTarget);
  await perform(async()=>{
   const payload={id:b.id,event_id:crypto.randomUUID(),kind,note:text(form,'note'),photo:await proofImage(form)};
   try{
    if(!navigator.onLine)throw new Error('offline');
    await api('trip-update','POST',payload);sync('Qayd reysga qo‘shildi.');
   }catch(e){
    if(e instanceof ApiError)throw e;
    await queueAction(user.id,'trip-update',payload);
    setStage(null);onMessage('Qayd oflayn navbatga saqlandi.');
   }
  });
 }
 function update(next:TripUpdateKind){setKind(next);setStage('update');setError('');}
 const contact=card?.private_handling;
 return <article className="dispatch-card" ref={root} data-active={active}>
  <button type="button" className="dispatch-heading" aria-expanded={open} onClick={()=>setOpen(value=>!value)}>
   <span className="dispatch-truck"><Truck size={22}/></span>
   <span className="dispatch-route">
    <span className={'status '+b.status}>{states[b.status]||'Reys'}</span>
    <strong>{b.origin} <ArrowRight size={15} aria-hidden="true"/> {b.destination}</strong>
    <small>{b.cargo_title} · {b.truck_title}</small>
   </span>
   <span className="dispatch-price"><strong>{b.price?money(b.price):'Kelishiladi'}</strong>{b.price>0&&<small>so‘m</small>}</span>
   <ChevronDown className="dispatch-chevron" size={18}/>
  </button>
  {open&&<div className="dispatch-body">
   {step>0&&<ol className="dispatch-progress" aria-label="Reys jarayoni">{['Taklif','Kelishildi','Yo‘lda','Yetkazildi'].map((label,index)=><li key={label} data-done={index<step}><span>{index<step?<Check size={13}/>:index+1}</span>{label}</li>)}</ol>}
   {b.quote&&<div className="dispatch-terms"><Wallet size={19}/><div><strong>{money(b.quote.price)} so‘m · {payments[b.quote.payment]}</strong><p>{b.quote.payment_term}</p><p>{prettyDate(b.quote.pickup_from)} – {prettyDate(b.quote.pickup_until)}</p>{b.quote.note&&<p>{b.quote.note}</p>}</div></div>}
   {b.amendment&&b.status==='accepted'&&<div className="dispatch-attention"><Clock3 size={17}/><div><strong>Yangi shartlar kutilmoqda</strong><p>{money(b.amendment.price)} so‘m, {prettyDate(b.amendment.pickup_from)} – {prettyDate(b.amendment.pickup_until)}. {b.amendment.payment_term}</p><p>{expired?'Taklif muddati tugagan.':'Tasdiqlanguncha avvalgi kelishuv amal qiladi.'}</p></div></div>}
   {b.status==='pending'&&<p className="fine">{expired?'Taklif muddati tugagan. Yangi narx va vaqt yuboring.':responseNeeded?'Sizdan javob kutilmoqda.':'Hamkor javobini kuting.'}</p>}
   {b.status==='cancelled'&&b.cancellation_reason&&<p className="dispatch-attention">{b.cancellation_reason}</p>}
   <div className="dispatch-actions">
    {responseNeeded&&!expired&&<button type="button" className="primary small" disabled={busy} onClick={()=>void perform(()=>transition('accepted'))}><Check size={16}/> Taklifni qabul qilish</button>}
    {canPropose&&<button type="button" className="secondary small" disabled={busy} onClick={()=>setStage(stage==='quote'?null:'quote')}><Wallet size={16}/>{b.status==='pending'?'Yangi narx va vaqt':'Shartlarni o‘zgartirish'}</button>}
    {b.status==='accepted'&&b.amendment&&b.amendment.by!==user.id&&!expired&&(['approve','decline'] as const).map(mode=><button key={mode} type="button" className={mode==='approve'?'primary small':'secondary small'} disabled={busy} onClick={()=>void perform(async()=>{
     await api('booking-terms','PATCH',{id:b.id,revision:b.amendment?.revision,mode});
     sync(mode==='approve'?'Yangi shartlar tasdiqlandi.':'Avvalgi shartlar saqlandi.');
    })}>{mode==='approve'?'Yangi shartlarni tasdiqlash':'Rad etish'}</button>)}
    {b.status==='accepted'&&driver&&<button type="button" className="primary small" disabled={busy} onClick={()=>void perform(()=>transition('loaded'))}><Check size={16}/> {(b.cargo_lot_count||0)>1?'Tashuvni boshladim':'Yukni ortdim'}</button>}
    {b.status==='loaded'&&cargoOwner&&<><button type="button" className="primary small" disabled={busy} onClick={()=>void perform(()=>transition('delivered'))}><FileCheck2 size={16}/> Yukni qabul qildim</button>
     <button type="button" className="secondary small" disabled={busy} onClick={()=>void perform(async()=>{
      const result=await api<{code:string;expiresAt:string}>('trip-handover','POST',{id:b.id,mode:'issue'});
      setIssued(result);setStage('code');
     })}>Qabul qiluvchiga kod olish</button></>}
    {b.status==='loaded'&&driver&&<button type="button" className="secondary small" onClick={()=>setStage('code')}>Topshirish kodini kiritish</button>}
    {driver&&b.status==='accepted'&&!has('at_pickup')&&<button type="button" className="secondary small" onClick={()=>update('at_pickup')}><MapPin size={16}/> Ortishga yetdim</button>}
    {driver&&b.status==='loaded'&&!has('at_dropoff')&&<button type="button" className="secondary small" onClick={()=>update('at_dropoff')}><MapPin size={16}/> Tushirishga yetdim</button>}
    {driver&&b.status==='loaded'&&!has('handed_over')&&<button type="button" className="secondary small" onClick={()=>update('handed_over')}><Camera size={16}/> Yukni topshirdim</button>}
    {driver&&active&&<button type="button" className="secondary small" disabled={trackingBusy||stale} onClick={()=>void onTrack(user.tracking_trip===b.truck_id?null:b.truck_id)}><MapPin size={16}/>{user.tracking_trip===b.truck_id?'GPS ulashni to‘xtatish':'GPS joylashuvini ulash'}</button>}
    {driver&&active&&<button type="button" className="text-button" onClick={()=>update('late')}><Clock3 size={16}/> Kechikyapman</button>}
    {b.status==='delivered'&&driver&&!has('payment_received')&&<button type="button" className="secondary small" onClick={()=>update('payment_received')}><Wallet size={16}/> To‘lovni oldim</button>}
    {b.status!=='cancelled'&&<button type="button" className="secondary small" onClick={()=>update('message')}><MessageSquare size={16}/> Xabar yozish</button>}
   </div>
   {b.status==='loaded'&&<details className="dispatch-disclosure"><summary>Topshirishda muammo bor</summary><div className="dispatch-actions">
    {(['partial','damaged','recipient_absent'] as const).map(event=><button type="button" className="secondary small" onClick={()=>update(event)} key={event}>{tripUpdateKinds[event]}</button>)}
   </div></details>}
   {stage==='quote'&&<form className="dispatch-editor" key={quote?.revision??0} onSubmit={propose}>
    <QuoteFields preset={quote}/><div className="dispatch-actions"><button type="button" className="secondary small" onClick={()=>setStage(null)}>Yopish</button><button className="primary small" disabled={busy}><Send size={15}/> Shartlarni yuborish</button></div>
   </form>}
   {stage==='update'&&<form className="dispatch-editor" key={kind} onSubmit={submitUpdate}>
    <strong>{tripUpdateKinds[kind]}</strong><Label title="Qisqa izoh"><textarea name="note" rows={2} maxLength={700} required={kind==='message'||kind==='late'} autoFocus/></Label>
    {photoKinds.includes(kind)&&<Label title="Topshirish rasmi (ixtiyoriy)"><input type="file" name="photo" accept="image/jpeg,image/png,image/webp"/></Label>}
    <div className="dispatch-actions"><button type="button" className="secondary small" onClick={()=>setStage(null)}>Yopish</button><button className="primary small" disabled={busy}><Send size={15}/> Qaydni yuborish</button></div>
   </form>}
   {stage==='code'&&b.status==='loaded'&&(cargoOwner&&issued
    ?<div className="dispatch-editor"><strong>Topshirish kodi · {issued.code}</strong><p className="fine">Qabul qiluvchiga yuboring. Kod {prettyDate(issued.expiresAt)} gacha amal qiladi.</p><button className="text-button" onClick={()=>{setStage(null);setIssued(null);}}>Kodni yashirish</button></div>
    :driver&&<form className="dispatch-editor" onSubmit={e=>{
     e.preventDefault();const code=text(new FormData(e.currentTarget),'code');
     void perform(async()=>{await api('trip-handover','POST',{id:b.id,mode:'verify',code,event_id:crypto.randomUUID()});sync('Yukni topshirish tasdiqlandi.');});
    }}><Label title="Qabul qiluvchidan olingan 6 xonali kod"><input name="code" inputMode="numeric" pattern="[0-9]{6}" required maxLength={6}/></Label>
     <div className="dispatch-actions"><button type="button" className="secondary small" onClick={()=>setStage(null)}>Yopish</button><button className="primary small" disabled={busy}>Kodni tasdiqlash</button></div>
    </form>)}
   {stage==='cancel'&&<form className="dispatch-editor" onSubmit={e=>{
    e.preventDefault();const reason=text(new FormData(e.currentTarget),'reason');
    void perform(()=>transition('cancelled',reason));
   }}><Label title="Bekor qilish sababi"><select name="reason" required><option value="">Sababni tanlang</option>
    {['Kelishilgan vaqtda bora olmayman','Yuk yoki mashina tayyor emas','Narx yoki shartlar o‘zgardi','Boshqa sabab'].map(x=><option key={x}>{x}</option>)}
   </select></Label><div className="dispatch-actions"><button type="button" className="secondary small" onClick={()=>setStage(null)}>Reysga qaytish</button><button className="secondary small danger" disabled={busy}>Bekor qilishni tasdiqlash</button></div></form>}
   <ErrorNotice error={error}/>
   {loading&&!card&&<p className="fine" role="status">Reys ma’lumotlari yuklanmoqda…</p>}
   {stale&&<p className="fine" role="status">{card?'Oxirgi saqlangan ma’lumotlar.':'Reys tafsilotlari olinmadi.'} <button type="button" className="text-button" onClick={()=>refresh(n=>n+1)}>Qayta yuklash</button></p>}
   {card&&<div className="dispatch-contact">
    <div><strong>{card.partner_name}</strong><small><ShieldCheck size={14}/> {card.partner_phone_verified?'Telefon tasdiqlangan':'Telefon tasdiqlanmagan'} · {card.partner_completed} ta yakunlangan reys</small>
     {card.partner_verified&&<small>Profil administrator tomonidan tekshirilgan</small>}
     {(active||b.status==='delivered')&&card.partner_phone&&<a href={'tel:'+card.partner_phone}><Phone size={15}/> {card.partner_phone}</a>}
    </div>
    {active&&<div><strong>Ombor va qabul qiluvchi</strong>
     {contact?.pickup_note&&<p>Ortish · {contact.pickup_note}</p>}
     {contact?.drop_note&&<p>Tushirish · {contact.drop_note}</p>}
     {contact?.receiver&&<p>{contact.receiver}</p>}
     {contact?.receiver_phone&&<a href={'tel:'+contact.receiver_phone}><Phone size={15}/> {contact.receiver_phone}</a>}
     <a href={'https://yandex.uz/maps/?pt='+card.pickup.join(',')+'&z=16'} target="_blank" rel="noreferrer"><MapPin size={15}/> Ortish manzilini ochish</a>
     <a href={'https://yandex.uz/maps/?pt='+card.dropoff.join(',')+'&z=16'} target="_blank" rel="noreferrer"><MapPin size={15}/> Tushirish manzilini ochish</a>
    </div>}
   </div>}
   {active&&<div className="dispatch-gps">
    <span>{position?'GPS · '+prettyDate(position.at):card?.gps_at?'Oxirgi GPS · '+prettyDate(card.gps_at):'GPS hali ulanmagan'}</span>
    <button type="button" className="text-button" disabled={busy} onClick={()=>void perform(async()=>{
     const {location}=await api<{location:{position:[number,number];gps_at:string}|null}>('trip-position','GET',undefined,{id:b.truck_id});
     setPosition(location?{at:location.gps_at,point:location.position}:null);
     if(!location)onMessage('Reys joylashuvi hozir mavjud emas.');
    })}>Joylashuvni yangilash</button>
    {position&&<a className="text-button" href={'https://yandex.uz/maps/?pt='+position.point.join(',')+'&z=16'} target="_blank" rel="noreferrer"><MapPin size={15}/> Xaritada ochish</a>}
   </div>}
   {card?.partner_id&&['accepted','loaded','delivered'].includes(b.status)&&<button className="text-button" disabled={busy} onClick={()=>void perform(async()=>{await api('assets','POST',{id:crypto.randomUUID(),kind:'partner',data:{title:card.partner_name,user_id:card.partner_id,note:''}});onMessage('Hamkor profil bo‘limiga saqlandi.');})}>Hamkorni saqlash</button>}
   {['accepted','loaded','delivered'].includes(b.status)&&<TripLedger booking={b} user={user}/>}
   {!!history.length&&<details className="dispatch-disclosure"><summary>Reys tarixi va xabarlar ({history.length})</summary><ol className="dispatch-history">
    {history.map(event=><li key={event.id}><div><strong>{tripUpdateKinds[event.kind]}</strong><small>{event.actor_id===user.id?'Siz':'Hamkor'} · {prettyDate(event.created_at)}</small>{event.note&&<p>{event.note}</p>}
     {event.photo_attached&&<button type="button" className="text-button" disabled={busy} onClick={()=>void perform(async()=>{
      if(photo?.id===event.id){setPhoto(null);return;}
      const result=await api<{photo:string}>('trip-photo','GET',undefined,{id:event.id});setPhoto({id:event.id,src:result.photo});
     })}><Camera size={15}/> {photo?.id===event.id?'Rasmni yopish':'Rasmni ko‘rish'}</button>}
     {photo?.id===event.id&&<img className="dispatch-proof" src={photo.src} alt="Reysga biriktirilgan topshirish rasmi"/>}
    </div></li>)}
   </ol></details>}
   <div className="dispatch-actions">
    {review}
    {['pending','accepted'].includes(b.status)&&stage!=='cancel'&&<button type="button" className="text-button danger" disabled={busy} onClick={()=>setStage('cancel')}>Bekor qilish</button>}
   </div>
  </div>}
 </article>;
}
export type HandlingDraft={
 pickup_until:string;drop_from:string;drop_until:string;pallets:string;item_size:string;
 stackable:boolean;forklift:boolean;flexible_payment:boolean;flexible_loading:boolean;
 pickup_note:string;drop_note:string;receiver:string;receiver_phone:string;
};
export function makeHandlingDraft(item?:Listing):HandlingDraft{
 const h=item?.handling,p=item?.private_handling;
 return {
  pickup_until:localTime(h?.pickup_until),drop_from:localTime(h?.drop_from),drop_until:localTime(h?.drop_until),
  pallets:h?.pallets?String(h.pallets):'',item_size:h?.item_size||'',
  stackable:!!h?.stackable,forklift:!!h?.forklift,flexible_payment:!!h?.flexible_payment,flexible_loading:!!h?.flexible_loading,
  pickup_note:p?.pickup_note||'',drop_note:p?.drop_note||'',receiver:p?.receiver||'',receiver_phone:p?.receiver_phone||''
 };
}
export function readHandling(value:HandlingDraft,kind:Listing['kind']){
 const date=(input:string)=>input?inputTime(input):undefined;
 const handling:Handling={
  pickup_until:date(value.pickup_until),drop_from:date(value.drop_from),drop_until:date(value.drop_until),
  flexible_payment:value.flexible_payment,
  ...(kind==='cargo'?{pallets:value.pallets?Number(value.pallets):undefined,item_size:value.item_size||undefined,
    stackable:value.stackable,forklift:value.forklift,flexible_loading:value.flexible_loading}:{})
 };
 const private_handling:PrivateHandling=kind==='cargo'?{
  pickup_note:value.pickup_note||undefined,drop_note:value.drop_note||undefined,
  receiver:value.receiver||undefined,receiver_phone:value.receiver_phone?value.receiver_phone.replace(/[\s()-]/g,''):undefined
 }:{};
 return {handling,private_handling};
}
export function HandlingFields({value,onChange,kind,part}:{value:HandlingDraft;onChange:(v:HandlingDraft)=>void;kind:Listing['kind'];part:'time'|'cargo'|'payment'}){
 const field=(key:keyof HandlingDraft,next:string|boolean)=>onChange({...value,[key]:next});
 if(part==='payment')return <label className="check"><input type="checkbox" checked={value.flexible_payment} onChange={e=>field('flexible_payment',e.target.checked)}/> Boshqa to‘lov shakli ham mumkin</label>;
 if(part==='time')return <details className="listing-options"><summary><Clock3 size={16}/> Ortish va tushirish vaqti <ChevronDown size={16}/></summary>
  <div><Label title="Ortish oynasining oxiri"><input type="datetime-local" value={value.pickup_until} onChange={e=>field('pickup_until',e.target.value)}/></Label>
   {kind==='cargo'&&<div className="form-grid"><Label title="Tushirish boshlanishi"><input type="datetime-local" value={value.drop_from} onChange={e=>field('drop_from',e.target.value)}/></Label>
    <Label title="Tushirish oynasining oxiri"><input type="datetime-local" value={value.drop_until} onChange={e=>field('drop_until',e.target.value)}/></Label></div>}
  </div></details>;
 if(kind==='truck')return null;
 return <details className="listing-options"><summary><MapPin size={16}/> Pallet, ombor va qabul qiluvchi <ChevronDown size={16}/></summary><div>
  <div className="form-grid"><Label title="Pallet soni"><input type="number" min={1} max={1000} value={value.pallets} onChange={e=>field('pallets',e.target.value)}/></Label>
   <Label title="Eng katta buyum o‘lchami"><input value={value.item_size} maxLength={80} onChange={e=>field('item_size',e.target.value)} placeholder="Masalan, 120 × 80 × 150 sm"/></Label></div>
  <label className="check"><input type="checkbox" checked={value.stackable} onChange={e=>field('stackable',e.target.checked)}/> Yukni ustma-ust joylash mumkin</label>
  <label className="check"><input type="checkbox" checked={value.forklift} onChange={e=>field('forklift',e.target.checked)}/> Yuk ko‘targich zarur</label>
  <label className="check"><input type="checkbox" checked={value.flexible_loading} onChange={e=>field('flexible_loading',e.target.checked)}/> Boshqa yuklash usuli ham mumkin</label>
  <p className="fine">Quyidagi to‘rtta maydon kelishuv tasdiqlangach reys kartasida ochiladi.</p>
  <Label title="Ortish darvozasi va mo‘ljal"><input maxLength={280} value={value.pickup_note} onChange={e=>field('pickup_note',e.target.value)}/></Label>
  <Label title="Tushirish darvozasi va mo‘ljal"><input maxLength={280} value={value.drop_note} onChange={e=>field('drop_note',e.target.value)}/></Label>
  <div className="form-grid"><Label title="Qabul qiluvchi ism-familiyasi"><input maxLength={80} value={value.receiver} onChange={e=>field('receiver',e.target.value)}/></Label>
   <Label title="Qabul qiluvchi telefoni"><input type="tel" maxLength={22} placeholder="+998 90 123 45 67" value={value.receiver_phone} onChange={e=>field('receiver_phone',e.target.value)}/></Label></div>
 </div></details>;
}

export function PreferencesPanel({user,onMessage}:{user:User;onMessage:(s:string)=>void}){
 const [settings,setSettings]=useState<Preferences|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [retry,again]=useState(0);
 useEffect(()=>{
  const control=new AbortController();
  setError('');
  void api<{preferences:Preferences}>('preferences','GET',undefined,{},control.signal).then(r=>{
   if(!control.signal.aborted)setSettings(r.preferences);
  }).catch(e=>{if(!control.signal.aborted)setError((e as Error).message);});
  return()=>control.abort();
 },[retry,user.id]);
 async function save(patch:Preferences){
  if(busy)return;
  setBusy(true);setError('');
  try{const r=await api<{preferences:Preferences}>('preferences','PATCH',patch);setSettings(r.preferences);onMessage('Sozlamalar saqlandi.');}
  catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 return <section className="surface dispatch-preferences"><h3><Bell size={19}/> Mashina va xabarnomalar</h3>
  <ErrorNotice error={error}/>
  {!settings?<button type="button" className="text-button" onClick={()=>again(n=>n+1)}>{error?'Qayta yuklash':'Yuklanmoqda…'}</button>:<>
   {settings.vehicle&&<div className="dispatch-terms"><Truck size={19}/><div><strong>{settings.vehicle.title}</strong><p>{vehicles[settings.vehicle.vehicle]} · {bodies[settings.vehicle.body]} · {settings.vehicle.weight} t</p>
    <button className="text-button" type="button" disabled={busy} onClick={()=>void save({vehicle:null})}>Saqlangan mashinani olib tashlash</button></div></div>}
   {!settings.vehicle&&user.role!=='shipper'&&<p className="fine">Mashina sozlamalarini keyingi e’lon uchun «E’lonlarim» bo‘limidan saqlashingiz mumkin.</p>}
   <label className="check"><input type="checkbox" checked={settings.notify_trips!==false} disabled={busy||!user.telegram_id} onChange={e=>void save({notify_trips:e.target.checked})}/> Reys va taklif xabarlarini Telegram’da olish</label>
   {!user.telegram_id?<p className="fine">Xabarnomalar uchun botda /start bosing va Telegram profilingizni ulang.</p>:<form className="dispatch-editor" key={JSON.stringify(settings.route_alert??null)} onSubmit={e=>{
    e.preventDefault();const form=new FormData(e.currentTarget);
    const from=text(form,'from'),to=text(form,'to');
    if(!from&&!to){setError('Xabar olish uchun kamida bitta shaharni tanlang.');return;}
    void save({route_alert:{from,to,kind:text(form,'kind')==='truck'?'truck':'cargo'}});
   }}><strong>Mos e’lonlar uchun xabar</strong>
    <Label title="Qidiruv turi"><select name="kind" defaultValue={settings.route_alert?.kind||(user.role==='shipper'?'truck':'cargo')}><option value="cargo">Yuklar</option><option value="truck">Mashinalar</option></select></Label>
    <div className="form-grid">{(['from','to'] as const).map(key=><Label key={key} title={key==='from'?'Qayerdan':'Qayerga'}>
     <select name={key} defaultValue={settings.route_alert?.[key]||''}><option value="">Barcha shaharlar</option>{Object.keys(cities).map(city=><option key={city}>{city}</option>)}</select>
    </Label>)}</div>
    <div className="dispatch-actions"><button className="primary small" disabled={busy}><Bell size={15}/> Xabar olishni saqlash</button>
     {settings.route_alert&&<button className="text-button" type="button" disabled={busy} onClick={()=>void save({route_alert:null})}>Qidiruv xabarini o‘chirish</button>}</div>
   </form>}
  </>}
 </section>;
}

export function EditListing({item,onSaved}:{item:Listing;onSaved:()=>void}){
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 return <details className="dispatch-disclosure"><summary>E’lon shartlarini tahrirlash</summary>
  <form className="dispatch-editor" onSubmit={async e=>{
   e.preventDefault();if(busy)return;
   const form=new FormData(e.currentTarget);setBusy(true);setError('');
   try{
    const until=text(form,'until');
    await api('listing-edit','PATCH',{id:item.id,departure:inputTime(text(form,'departure')),pickup_until:until?inputTime(until):null,price:Number(form.get('price')||0),description:text(form,'description')});
    onSaved();
   }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }}>
   <div className="form-grid">
    <Label title="Jo‘nash vaqti"><input type="datetime-local" name="departure" required defaultValue={localTime(item.departure)}/></Label>
    <Label title="Ortish oynasining oxiri"><input type="datetime-local" name="until" defaultValue={localTime(item.handling?.pickup_until)}/></Label>
   </div>
   <Label title="Narx, so‘m"><input type="number" name="price" min={0} max={1_000_000_000} step={1} defaultValue={item.price}/></Label>
   <Label title="Izoh"><textarea name="description" rows={2} maxLength={1500} defaultValue={item.description}/></Label>
   <ErrorNotice error={error}/><button className="primary small" disabled={busy}><Check size={15}/> O‘zgarishlarni saqlash</button>
  </form>
 </details>;
}

export function DetourEstimate({truck,cargo}:{truck?:Listing;cargo?:Listing}){
 const [state,setState]=useState<{busy?:boolean;error?:string;km?:number;minutes?:number}>({});
 const request=useRef(0);
 useEffect(()=>{setState({});request.current++;return()=>{request.current++;};},[truck?.id,cargo?.id]);
 if(!truck?.route?.length||!cargo)return null;
 async function calculate(){
  if(!truck||!cargo||state.busy)return;
  const token=++request.current;
  setState({busy:true});
  try{
   const base=listingRoutePoints(truck);
   const ordered=[...base.slice(1,-1),...listingStops(cargo).map(stop=>stop.point)]
    .map(point=>({point,along:project(point,truck.route).fraction})).sort((a,b)=>a.along-b.along).map(entry=>entry.point);
   const withCargo=[base[0],...ordered,base.at(-1)!].filter((point,index,all)=>index===0||point.some((n,i)=>n!==all[index-1][i]));
   const {routes}=await api<{routes:RoadRoute[]}>('routes','POST',{points:withCargo});
   const plain={distance_km:truck.distance_km,duration_seconds:undefined},extra=routes[0];if(!extra)throw new Error('Marshrut topilmadi.');
   if(token!==request.current)return;
   const minutes=plain.duration_seconds!==undefined&&extra.duration_seconds!==undefined?Math.max(0,Math.round((extra.duration_seconds-plain.duration_seconds)/60)):undefined;
   setState({km:Math.max(0,Math.round((extra.distance_km-plain.distance_km)*10)/10),minutes});
  }catch(e){if(token===request.current)setState({error:(e as Error).message});}
 }
 return <div className="dispatch-detour"><button type="button" className="text-button" disabled={state.busy} onClick={()=>void calculate()}>
  <Route size={16}/>{state.busy?'Yo‘l hisoblanmoqda…':'Qo‘shimcha yo‘lni hisoblash'}
 </button>{state.km!==undefined&&<p role="status">+{state.km} km{state.minutes!==undefined?' · +'+state.minutes+' daqiqa':''}. Ortish va kutish vaqti alohida.</p>}{state.error&&<p className="fine" role="status">{state.error}</p>}</div>;
}
