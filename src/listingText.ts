export type ListingCurrency = 'UZS' | 'USD' | 'EUR' | 'RUB' | 'KZT';

export type ParsedListingText = {
 origin?:string; destination?:string; waypoints:string[]; title?:string; weight?:number;
 body?:'tent'|'ref'|'bort'|'van'|'manipulator'; vehicle_count?:number; price?:number;
 currency?:ListingCurrency; price_label?:string; payment_term?:string; departure_label?:string;
 temp_min?:number; temp_max?:number; customs_place?:string; requirements:string[]; source_text:string;
};

const clean=(value:string)=>value.replace(/<[^>]*>/g,' ').replace(/&#x20;|&nbsp;/gi,' ')
 .replace(/[\\*_`]/g,' ').replace(/\s+/g,' ').trim();
const numeric=(value:string)=>Number(value.replace(/\s/g,'').replace(',','.'));
const place=(value:string)=>clean(value)
 .replace(/^[\d\s\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]+/gu,'')
 .replace(/[\s:;,.-]+$/g,'').replace(/^(?:Россия|Узбекистан|O['’]?zbekiston)\s*,?\s*/iu,'').slice(0,100).trim();

function routeFromText(raw:string){
 const lines=raw.split(/\r?\n/).map(clean).filter(Boolean);
 for(const line of lines){
  const parts=line.split(/\s*(?:➜|➡️?|→|—>|->|–>|⇒)\s*/u).map(place).filter(v=>v.length>=2);
  if(parts.length>=2)return parts;
 }
 for(const line of lines){
  if(/(?:ЮК|ГРУЗ|ФРАХТ|ОПЛАТА|YUK|NARX|ВЕС|ТОНН)/iu.test(line))continue;
  const match=line.match(/^(.{2,80}?)\s+[–—-]\s+(.{2,80})$/u);
  if(match){const parts=[place(match[1]),place(match[2])].filter(v=>v.length>=2);if(parts.length===2)return parts;}
 }
 return [] as string[];
}

function priceFromText(raw:string){
 const normalized=clean(raw);
 if(/(?:ФРАХТ|СТАВКА|НАРХ|NARX|FRAXT|FREIGHT)\s*:?\s*(?:КЕЛИШИЛАДИ|ДОГОВОР)/iu.test(normalized))return {price:0,price_label:'Kelishiladi'};
 const match=normalized.match(/(?:ФРАХТ|СТАВКА|НАРХ|NARX|FRAXT|FREIGHT)\s*:?\s*(?:КАМБО\s*)?([\d\s]+(?:[.,]\d+)?)\s*(МЛН|MILLION|MING|ТЫС)?\s*(\$|USD|ДОЛЛАР|€|EUR|ЕВРО|SO['’]?M|СЎМ|СУМ|UZS|₽|RUB|РУБ|₸|KZT|ТЕНГЕ)?/iu);
 if(!match)return {};
 let price=numeric(match[1]);if(!Number.isFinite(price)||price<=0)return {};
 if(/МЛН|MILLION/iu.test(match[2]||''))price*=1_000_000;
 if(/MING|ТЫС/iu.test(match[2]||''))price*=1_000;
 const token=(match[3]||'').toUpperCase();
 const currency:ListingCurrency=/\$|USD|ДОЛЛАР/u.test(token)?'USD':/€|EUR|ЕВРО/u.test(token)?'EUR':/₽|RUB|РУБ/u.test(token)?'RUB':/₸|KZT|ТЕНГЕ/u.test(token)?'KZT':'UZS';
 return {price:Math.round(price),currency,price_label:`${new Intl.NumberFormat('uz-UZ').format(price)} ${currency}`};
}

export function parseListingText(raw:string):ParsedListingText{
 const source_text=raw.trim().slice(0,6000),normalized=clean(source_text),route=routeFromText(source_text);
 const weightMatch=normalized.match(/(?:ВЕС|ВАЗНИ|ОҒИРЛИГИ|OG['’]?IRLIGI|⚖️?)?\s*:?\s*(\d{1,3}(?:[.,]\d+)?)\s*(?:ТОННА|ТОНН|TONNA|TONA|T\b)/iu);
 const kgMatch=normalized.match(/(\d{3,6})\s*(?:КГ|KG)\b/iu);
 const countMatch=normalized.match(/(?:КЕРАК|НУЖН\w*|KERAK|ТРАНСПОРТ)?\s*(\d{1,2})\s*(?:ТА|TA|ШТ|АВТО|ФУРА)/iu);
 const cargoMatch=normalized.match(/(?:ЮК|ГРУЗ|YUK)\s*:\s*(.{2,120}?)(?=\s+(?:⚖|ВЕС|ВАЗН|ОҒИР|ТРАНСПОРТ|МАШИНА|ФРАХТ|СТАВКА|ТОНН|TON)|$)/iu);
 const tempMatch=normalized.match(/([+-]?\d{1,2})\s*(?::|\.\.|…|–|—|-)\s*([+-]?\d{1,2})\s*°?C/iu);
 const customsMatch=normalized.match(/(?:РАСТАМОЖКА|ТАМОЖНЯ|БОЖХОНА)\s*:\s*(.{2,100}?)(?=\s+(?:ЮК|ГРУЗ|ВЕС|ТРАНСПОРТ|ФРАХТ|$))/iu);
 const advance=normalized.match(/(?:АВАНС|AVANS)\s*:?\s*([\d\s]+(?:[.,]\d+)?\s*(?:%|\$|USD|€|EUR|SO['’]?M|СЎМ|UZS)?)/iu);
 const payment=normalized.match(/(?:ТЎЛОВ|ОПЛАТА|TO['’]?LOV)\s*:\s*(.{2,100}?)(?=\s+(?:АВАНС|ЮК|ГРУЗ|ФРАХТ|$))/iu);
 const date=normalized.match(/(?:ЮК ТАЙЁР|ПОГРУЗКА|ЗАГРУЗКА|САНА|DATE)\s*:?\s*(.{2,40}?)(?=\s+(?:ЮК|ГРУЗ|ФРАХТ|$))/iu);
 const requirements=[/\bTIR\b/iu.test(normalized)?'TIR':'',/(?:ДОЗВОЛ|DOZVOL|РУХСАТ)/iu.test(normalized)?'Dozvol':'',/\bADR\b/iu.test(normalized)?(/(?:ADR\s*(?:КЕРАК ЭМАС|НЕ НУЖЕН))/iu.test(normalized)?'ADR kerak emas':'ADR'):'',/(?:ПЛОМБА|PLOMBA)/iu.test(normalized)?'Plomba':'',/(?:ОБРЕШ[ЕЁ]ТКА)/iu.test(normalized)?'Obreshetka':''].filter(Boolean);
 const body=/(?:РЕФ\b|РЕФРИЖ|REF\b|REFRIG)/iu.test(normalized)?'ref':/(?:МАНИПУЛЯТОР|MANIPULATOR)/iu.test(normalized)?'manipulator':/(?:БОРТ|BORT)/iu.test(normalized)?'bort':/(?:ФУРГОН|YOPIQ|VAN\b)/iu.test(normalized)?'van':/(?:ТЕНТ|TENT)/iu.test(normalized)?'tent':undefined;
 const weight=weightMatch?numeric(weightMatch[1]):kgMatch?numeric(kgMatch[1])/1000:undefined;
 const paymentParts=[payment?clean(payment[1]):'',advance?`Avans: ${clean(advance[1])}`:''].filter(Boolean);
 return {origin:route[0],destination:route.at(-1),waypoints:route.slice(1,-1),title:cargoMatch?clean(cargoMatch[1]).slice(0,120):undefined,weight:weight&&weight>0&&weight<=100?weight:undefined,body,vehicle_count:countMatch?Math.max(1,Math.min(100,Number(countMatch[1]))):undefined,...priceFromText(source_text),payment_term:paymentParts.join('; ')||undefined,departure_label:date?clean(date[1]):undefined,temp_min:tempMatch?Math.min(Number(tempMatch[1]),Number(tempMatch[2])):undefined,temp_max:tempMatch?Math.max(Number(tempMatch[1]),Number(tempMatch[2])):undefined,customs_place:customsMatch?clean(customsMatch[1]):undefined,requirements,source_text};
}

export function listingPriceLabel(value:{price?:number;price_currency?:string;price_label?:string}){
 if(value.price_label?.trim())return value.price_label.trim();
 if(!value.price)return 'Kelishiladi';
 return `${new Intl.NumberFormat('uz-UZ').format(value.price)} ${value.price_currency||'UZS'}`;
}
