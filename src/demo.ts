import { cities, distance, type Listing, type Point } from './domain.js';
// Demonstration data is never inserted into Neon. No real contact details.
const now=Date.now();
const examples: [string,string,string,number,number,'cargo'|'truck',number][]=[
 ['Toshkent','Samarqand','Qurilish materiallari',4,1800000,'cargo',0],
 ['Toshkent','Farg‘ona','Qadoqlangan oziq-ovqat',2,1200000,'cargo',1],
 ['Jizzax','Navoiy','Mebel va uy jihozlari',1.5,850000,'cargo',2],
 ['Andijon','Toshkent','To‘qimachilik mahsulotlari',3,1600000,'cargo',3],
 ['Samarqand','Buxoro','Maishiy texnika',2.5,950000,'cargo',4],
 ['Guliston','Samarqand','Qurilish asboblari',1,600000,'cargo',5],
 ['Toshkent','Buxoro','MAN · Tent',20,3200000,'truck',6],
 ['Toshkent','Andijon','Isuzu · Yopiq kuzov',5,1800000,'truck',7],
 ['Farg‘ona','Toshkent','Fura · Tent',20,2800000,'truck',8],
 ['Samarqand','Toshkent','Porter · Tent',2,1200000,'truck',9]
];
export const demoListings:Listing[]=examples.map(([origin,destination,title,weight,price,kind,i])=>{
 const pickup=cities[origin],dropoff=cities[destination];
 const route:Point[]=origin==='Toshkent'&&destination==='Buxoro'?[pickup,cities.Guliston,cities.Jizzax,cities.Samarqand,cities.Navoiy,dropoff]:[pickup,dropoff];
 return {id:`00000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,owner_id:`demo-${i}`,kind,title,origin,destination,pickup,dropoff,position:pickup,route,route_kind:'approximate',distance_km:Math.round(distance(pickup,dropoff)),weight,volume:weight*4,length:kind==='truck'?13:2,free_weight:i===6?8:weight,free_volume:i===6?32:weight*4,free_length:i===6?6:kind==='truck'?13:2,body:i===7?'van':'tent',vehicle:weight>=10?'fura':weight>2?'isuzu':'porter',payment:i===3?'bank_vat':'cash',payment_term:'Yuk tushirilganda',price,departure:new Date(now+2*3600000).toISOString(),expires_at:new Date(now+48*3600000).toISOString(),created_at:new Date(now-i*12*60000).toISOString(),dogruz:true,urgent:i===1,status:'active',description:'Bu namuna e’lon. Haqiqiy buyurtma emas. Neon ulangach, bu ma’lumotlar o‘rniga foydalanuvchilar e’lonlari ko‘rinadi.',owner_name:['Azizbek Karimov','Vodiy Trade','Jizzax Mebel','Atlas Textile'][i%4],owner_role:kind==='truck'?'driver':i===3?'dispatcher':'shipper',verified:false,rating:undefined,plate:'',loading:'rear',temp_min:null,temp_max:null};
});
