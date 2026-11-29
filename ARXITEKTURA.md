# E-Logistika: arxitektura va amaldagi cheklovlar

2026-11-30 holati.

## Tuzilma

Frontend React, TypeScript va Vite asosida. `api/handler.ts` Vercel Node Function barcha API amallariga xizmat qiladi. Baza Neon PostgreSQL + PostGIS. Oflayn navbat Dexie/IndexedDB’da. Yandex Maps JavaScript API 3.0 brauzer xaritasini ko‘rsatadi; `server/routing.ts` server Router API javobini tekshiradi. Qo‘shimcha doimiy server, Redis yoki WebSocket yo‘q.

`src/domain.ts` frontend va server uchun bir xil Zod sxemalari, bekatlar, yuk partiyalari va moslik hisobini beradi. API ichidagi eski takroriy sxema olib tashlangan. Asosiy ro‘yxat 30 soniyada yangilanadi; qidiruvda qisqa kechikish ortiqcha so‘rovlarni kamaytiradi.

## E’lon, bekat va yuk partiyasi

`listings.stops` 2–12 ta tartiblangan `{label, point, note}` obyektidan iborat. Koordinata `[longitude, latitude]` formatida. Birinchi/oxirgi bekat e’lonning manzili va koordinatalariga teng bo‘lishi shart. Ketma-ket nuqtalar kamida 50 metr, boshlanish va tugash kamida 1 km farq qiladi. Yopiq aylana reys hozir qabul qilinmaydi; qaytishga alohida e’lon kerak.

`listings.route_guides` 0-20 ta `{point, segment}` yo'nalish nuqtasidan iborat. Ular yuklash yoki tushirish bekati emas va yuk partiyalari hamda sig'im hisobiga kirmaydi. Foydalanuvchi avtomatik marshrut noto'g'ri yo'ldan o'tsa, tegishli bekatlar oralig'ini tanlab, kerakli avtomobil yo'li ustiga bitta yoki bir nechta nuqta qo'yadi. 009 migratsiya ushbu nuqtalarni alohida JSONB ustunda saqlaydi.

`listings.cargo_lots` yuk uchun 1–24 ta `{title, pickup_stop, dropoff_stop, weight, volume, length}` obyektidir. Bekat indekslari noldan boshlanadi. Tushirish indeksi ortish indeksidan katta. Barcha partiyalar bitta transportga, bitta booking sifatida band qilinadi. Har partiyaning alohida holati yoki alohida tashuvchisi yo‘q; “barcha partiyalar ortildi/yetkazildi” tasdig‘i umumiy.

Vazn, hajm va uzunlik mustaqil hisoblanadi. Yuk e’lonidagi ushbu uch qiymat har segmentdagi bir vaqtda tashiladigan partiyalar yig‘indilarining eng katta qiymatiga teng. Server mijoz yuborgan yig‘indini qayta tekshiradi. Partiyalar bo‘lmasa eski ikki manzilli e’lon kabi bitta partiya tuziladi. Transport e’lonida yuk partiyasi bo‘lmaydi.

Eski 001-008 migratsiyalar o'zgartirilmagan. 008 migratsiya yuk partiyalarini qo'shadi va booking funksiyalarini yangilaydi. 005 migratsiya eski e'lon manzillaridan bekatlar yaratadi, 009 migratsiya esa yo'nalish nuqtalarini qo'shadi. Mavjud yozuvlar o'chirilmaydi.

## Marshrut va moslik

Brauzer Yandex JavaScript API `route({type:'driving'})` funksiyasi bilan muharrirda avtomobil yo'lini tez ko'rsatadi. Hisoblash nuqtalari bekatlar va ularning orasidagi yo'nalish nuqtalaridan tartib bilan tuziladi. Server `YANDEX_ROUTER_API_KEY` orqali shu to'liq ketma-ketlikni Router API'ga beradi va e'lon saqlanishidan oldin marshrutni mustaqil qayta hisoblaydi. Javobdagi `[latitude, longitude]` koordinatalari dastur formatiga aylantiriladi. Qisman, xato yoki yaroqsiz javob bazaga saqlanmaydi. Kalit yoki xizmat bo'lmasa yangi e'lon yaratish 503 xato bilan to'xtaydi; to'g'ri chiziqli fallback yo'q.

Xarita, PostGIS qidiruvi va sig‘im hisobi bir xil serverda saqlangan yo‘l geometriyasidan foydalanadi. Faqat eski `approximate` e’lon ochilsa, brauzer uni Yandex orqali vaqtincha qayta quradi; bu natija bazaga yozilmaydi. `YANDEX_GEOCODER_API_KEY` faqat serverda, autentifikatsiyali manzil qidiruvi uchun; `VITE_YANDEX_MAPS_API_KEY` brauzer xaritasi va interaktiv preview uchun ishlatiladi. Kalitlarni tegishli provayder mahsuloti va muhitga mos cheklash kerak.

`cargo_route_compatible` barcha yuk bekatlarini transportning saqlangan yo‘l chizig‘iga proyeksiyalaydi; 15 km koridor va ketma-ketlik tekshiriladi. `cargo_intervals` har partiyaning transportdagi boshlanish/tugash ulushini beradi. Murakkab o‘zini kesuvchi yoki bir nuqtaga qaytadigan yo‘llarda eng yaqin proyeksiya noto‘g‘ri segmentni tanlashi mumkin; bunday marshrutlarni alohida reyslarga ajratish kerak.

Dogruz qidiruvi sig‘im, to‘lov, kuzov, yuklash, harorat, 24 soatlik jo‘nash oralig‘i va GPS ortida qolgan nuqtani tekshiradi. SQL segment sig‘imini tekshirgandan keyin frontenddagi eng band segment bo‘sh joyi ikkinchi marta cheklov sifatida ishlatilmaydi. Eng yangi 200 nomzod ichidan 20 natija qaytadi. Qo‘shimcha masofa haqiqiy detour yoki ETA emas; nuqtalarning chiziqqacha masofasi asosidagi taxmin.

Router `driving` rejimida. Yuk avtomobili gabariti, pullik yo‘l, chegaradan o‘tish, bojxona va yo‘l ruxsatlarini hisoblaydi degan kafolat yo‘q. Qaytish yuklari faqat nomzod; alohida transport reysi kerak.

## Tranzaksiya, sig‘im va vakolat

`offer_booking` ikkala e’lonni ID tartibida qulflaydi. `change_booking` avval foydalanuvchi/event advisory lock, keyin ID tartibida e’lonlar, undan keyin booking satrini qulflaydi. `close_listing` bilan qarama-qarshi satr qulfini olish tartibi bartaraf etilgan.

Taklif yuborish sig‘imni band qilmaydi. Qarshi tomon qabul qilganda e’lonning faolligi, muddat, telefon/onboarding, blok holati, marshrut, vaqt, jihoz va sig‘im qayta tekshiriladi. Bitta yukni ikki transportga band qilish UNIQUE indeks bilan ham cheklangan. Dogruzga rozilik bo‘lmasa boshqa faol yuk bilan bir reysda birlashtirilmaydi.

`route_capacity_available` amaldagi barcha accepted/loaded yuk partiyalari va yangi yukning segment chegaralarida uch o‘lchovni hisoblaydi. Tushirish chegarasi keyingi segmentni band qilmaydi. `refresh_truck_capacity` har holat o‘zgarganda sig‘imni barcha amaldagi buyurtmalardan qayta hisoblaydi; ketma-ket ayrish/qo‘shishdagi xatolar to‘planmaydi. `free_*` eng band segmentdagi qoldiq, butun reys bo‘yicha bir xil bo‘sh joy degani emas.

Avvaldan qabul qilingan, yangi koridorga mos kelmaydigan buyurtmalar butun reysda konservativ band hisoblanadi. Migratsiya ularning sig‘imini tasodifan bo‘shatmaydi.

Holatlar: pending → accepted → loaded → delivered. Pending yoki accepted bekor qilinadi; loaded oddiy bekor qilinmaydi. Haydovchi ortishni, yuk egasi yetkazishni tasdiqlaydi. Bekor qilingan yukning muddati tugagan bo‘lsa closed holatiga o‘tadi. Qayta yuborilgan event aynan oldingi natijani qaytaradi; boshqa amal uchun o‘sha event ishlatilmaydi.

Oddiy foydalanuvchi faqat o‘z e’lonini yopadi. Faol accepted/loaded booking mavjud bo‘lsa admin ham oddiy yopish bilan cheklovni chetlab o‘tolmaydi. Admin yopishi/bekor qilishi va audit yozuvi bitta SQL tranzaksiyada. Yopilganda pending takliflar bekor qilinadi va GPS tanlovi o‘chiriladi.

## Kirish va GPS

Telefon Telegram’ning o‘z kontaktini yuborish tugmasi bilan tasdiqlanadi. `initData` HMAC va vaqt orqali serverda tekshiriladi. Parol scrypt bilan xeshlanadi; telefon orqali kirish va Telegram kodi bilan parolni tiklash bor. Tiklashda eski sessiyalar yopiladi. Kodlar muddat va urinish soni bilan cheklangan.

Admin hisoblari/sessiyalari oddiy foydalanuvchidan alohida; oddiy `users.admin` belgisi admin endpointlariga kirish bermaydi. Barcha yozish so‘rovlarida origin va JSON tekshiriladi; Telegram webhook alohida secret bilan himoyalangan. Kontaktlar ochiq feed’da yo‘q, alohida cheklangan endpointdan olinadi. Rate limit bazada saqlanadi.

Sessiya tokeni `sessionStorage`da. MFA, hujjat KYC, CAPTCHA, cookie sessiyasi va to‘liq CSP hali yo‘q. Telefon tasdig‘i hujjat orqali shaxsni tasdiqlash hisoblanmaydi.

GPS faqat foydalanuvchi tanlagan faol transport reysiga yoziladi. Brauzer ochiq/oldingi planda ishlaydi; Telegram Live Location alohida qo‘llanadi. Faqat oxirgi nuqta saqlanadi, tarixiy trek va yo‘lga avtomatik bog‘lash yo‘q. Brauzer GPS vaqti 6 soatdan eski yoki 30 soniyadan ortiq kelajak bo‘lsa rad etiladi.

## Ekran, qidiruv va oflayn rejim

E’lonlar bosh sahifa, xarita esa alohida bo‘lim. Qidiruv va saralash serverda, demo rejimida mahalliy. Keyingi sahifa birinchi N yozuvni qayta oladi; 30 soniyalik yangilanish ham yuklangan hajmni saqlaydi. Bitta filtr bo‘yicha ko‘pi bilan 1000 natija; undan ko‘p bo‘lsa filtrni aniqlashtirish xabari beriladi. Bu cursor pagination emas.

Bekat shahar tanlovi, xarita bosilishi, GPS yoki geocoder bilan belgilanadi. Bekat tartibi o‘zgarsa yuk partiyasi bog‘lanishi qayta tekshiriladi. E’lon tafsilotlari barcha bekatlar, mo‘ljallar va yuk partiyalarini ko‘rsatadi. E’lon qoralamasi foydalanuvchi ID bo‘yicha brauzerda saqlanadi.

Feed keshi filtr bo‘yicha ajratilgan. Holat/GPS oflayn navbati user ID bo‘yicha ajratilgan, event UUID takrorlanishni oldini oladi. Server xatosi yoki kechikish muvaffaqiyat deb ko‘rsatilmaydi. Service Worker faqat ilova qobig‘ini keshlaydi; API va xarita tayllari keshlanmaydi. Brauzer xotirasi kafolatli arxiv emas.

## Tekshiruv va chiqarish

Avvalgi bosqichda 14 ta mahalliy avtomatik test o'tgan. Yo'nalish nuqtalari uchun 15-test qo'shildi, ammo joriy bosqichda `node_modules` mavjud emasligi sababli test to'plami qayta ishga tushmadi. Server `.ts` fayllari Node 24 sintaksis tekshiruvidan o'tdi, TSX/CSS fayllarida kod juftliklari va UTF-8 yaxlitligi tekshirildi. DNS cheklovi sababli yangi npm paketlari o'rnatilmadi; to'liq TypeScript build, brauzer va haqiqiy PostgreSQL/PostGIS sinovi bajarilmadi. Production'ga hech narsa chiqarilmadi.

`Verify application` workflow paketlar o‘rnatilishi, test, build, toza PostGIS bazasida barcha migratsiyalar va `tests/booking-regression.sql`ni tekshiradi. `Neon database` main’dagi shu tekshiruv muvaffaqiyatidan keyin migratsiya qiladi. Vercel alohida ulangan bo‘lsa uning avtomatik deployi bilan migratsiya vaqtini muvofiqlashtirish kerak.

Katta ishga tushirishdan oldin: haqiqiy Telegram/Yandex sinovi, mobil brauzer, parallel booking yuklamasi, backup/restore, retention siyosati, production monitoring. Bular ushbu sessiyada bajarilgan deb hisoblanmaydi.
