# E-Logistika: arxitektura va ishlash prinsiplari

## Tanlangan tuzilma

Frontend: React + TypeScript + Vite. Xarita: Yandex Maps JavaScript API 3.0; marker, yo‘nalish va masofa mantiqi ilovaning o‘zida. Backend: barcha endpointlarni saqlaydigan bitta `api/handler.ts` Vercel Node Function. Baza: Neon PostgreSQL, PostGIS va SQL funksiyalar. Brauzer oflayn navbati: Dexie/IndexedDB.

Hujjatlardagi Fastify/Redis/WebSocket monorepozitoriysi foydalanuvchining sodda papka va Vercel talabi sababli ko‘chirilmagan. Mavjud tanlov doimiy processga tayanmaydi: ekrandagi ro‘yxat har 30 soniyada so‘raladi; yashirin sahifada so‘rovlar kamaytiriladi. Bu millisekundli realtime emas. Vercel imkoniyatlari o‘zgarishi mumkin; polling tanlovi uzoq yashovchi ulanish va qo‘shimcha infratuzilmani talab qilmaslik uchun qilingan.

## Oqim

1. Brauzer `/api?action=config`dan demo va integratsiya holatini oladi.
2. Ochiq e’lonlar `/api?action=listings`dan keladi. Neon ulanmasa, faqat belgilangan demo e’lonlar qaytadi. Neon ulangan, ammo ishlamayotgan bo‘lsa, tizim yashirincha demo rejimga o‘tmaydi.
3. Kirishda server yangi tasodifiy sessiya tokeni beradi. Bazada tokenning SHA-256 xeshi, brauzerda `sessionStorage`dagi asl token saqlanadi.
4. Keyingi himoyalangan so‘rovlarda `Authorization: Bearer ...` yuboriladi. Sessiya 7 kun amal qiladi; tab yopilganda brauzerdagi token yo‘qolishi mumkin.
5. E’lon shakli Zod orqali serverda tekshiriladi. Rol, telefon, sanalar va koordinata oralig‘i ham tekshiriladi.
6. Baza koordinatalar orasidagi taxminiy chiziqni saqlaydi. E’lon tanlanganda brauzer Yandex Router’dan avtomobil yo‘li geometriyasini olib, xaritada yo‘llar ustidan chizadi; Router ishlamasa saqlangan punktir chiziqqa qaytadi.
7. Takliflar `offer_booking`, holat o‘zgarishlari `change_booking` SQL funksiyalari ichida bajariladi.
8. Xarita va kabinet navbatdagi yangilanishda yangi holatni oladi.

## Baza jadvallari

| Jadval | Mazmuni |
| --- | --- |
| `users` | Telefon, Telegram identifikatori, rol, profil, telefon/onboarding/admin/tasdiq/blok holati, tanlangan GPS reysi |
| `sessions` | Xeshlangan token va amal muddati |
| `phone_verifications` | Web ro‘yxatdan o‘tish uchun bir martalik Telegram deep-link, kod va amal muddati |
| `telegram_states` | Botdagi telefon/ism/tasdiqlash qadamining vaqtinchalik holati |
| `telegram_updates` | Telegram webhook update ID’lari bo‘yicha takroriy ishlashdan himoya |
| `listings` | Yuk va transport e’lonlari, koordinatalar, marshrut, sig‘im, narx va vaqt |
| `bookings` | Yuk–transport kelishuvi va uning bosqichi |
| `events` | Foydalanuvchi + UUID bo‘yicha bajarilgan holat amallari |
| `reviews` | Yetkazilgan kelishuv bo‘yicha bir martalik ikki tomonlama baho |
| `reports` | E’lon bo‘yicha shikoyatlar |
| `rate_limits` | Auth, kontakt va yozish so‘rovlarining bazadagi cheklagichi |

Soddalik uchun alohida `vehicles` jadvali yo‘q: transport e’loni ayni reys va unga ajratilgan sig‘imni ifodalaydi. Alohida park boshqaruvi keyingi evolyutsiya. Bitta avtomobil uchun takroriy e’lon berilishini davlat raqami orqali global taqiqlash yo‘q; operator buni nazorat qilishi kerak.

## Tranzaksiya va sig‘im

`offer_booking` ikkala e’lon satrini ID bo‘yicha tartiblab `FOR UPDATE` bilan qulflaydi. E’lon turi, egalik, holat, muddat, moslik va sig‘imni tekshirib pending taklif yaratadi. Shu juftlikning bir nechta faol taklifi qisman UNIQUE indeks bilan cheklanadi.

`change_booking` avval user/event kaliti uchun tranzaksion advisory lock, keyin booking satri va e’lon satrlarini qulflaydi. Natija `events`ga yozilishi, booking holati va sig‘im o‘zgarishi bitta tranzaksiya ichida sodir bo‘ladi. Tranzaksiya xato bo‘lsa hammasi rollback bo‘ladi.

Ruxsat etilgan yo‘l:

```text
pending -- qarshi tomon --> accepted -- haydovchi --> loaded -- yuk egasi --> delivered
   \                          \
    +--> cancelled             +--> cancelled
```

`accepted`da vazn, hajm va uzunlik ayriladi. `delivered`da yoki `accepted → cancelled`da qaytariladi. `pending → cancelled` sig‘imni o‘zgartirmaydi. DB CHECK cheklovlari salbiy yoki ajratilganidan katta sig‘imni to‘sadi. Float yaxlitlash uchun kichik epsilon ishlatiladi; qaytarishda yuqori chegara saqlanadi.

Bir cargo uchun accepted/loaded kelishuv bittadan oshmaydi. Ikki haydovchi bir vaqtda tasdiqlasa ham satr qulfi va UNIQUE indeks himoya qiladi. Taklifni yuborgan foydalanuvchi o‘zi qabul qila olmaydi. Bir foydalanuvchining o‘z yukini o‘z mashinasiga shu kelishuv orqali berishi ruxsat etilmaydi.

Turli UUID bilan bir xil statusni qayta bosish konflikt beradi; ayni UUID qayta kelganda avvalgi natija qaytariladi. UUID boshqa booking yoki action bilan qayta ishlatilsa konflikt bo‘ladi. Pending takliflar avtomatik qabul qilinmaydi va o‘zlari sig‘im band qilmaydi. Yuk boshqa transportga band bo‘lgach eski pending taklifni qabul qilish rad etiladi.

Bir reysdagi yuklarning ketma-ket tushish joyiga qarab segmentli sig‘im optimizatsiyasi yo‘q: band qilingan har bir yuk yetkazishgacha umumiy sig‘imni band qiladi. Bu konservativ hisob. Qaytish yukiga yangi reys yaratiladi.

## Dogruz va PostGIS

Saqlash formati `[longitude, latitude]`. `pickup`, `dropoff`, `route` JSONB’dan generated PostGIS ustunlari olinadi. `::geography` so‘rovlari uchun mos expression GiST indekslari mavjud.

Server faol truck uchun 15 km koridor ichidagi yuklarning olish va tushirish nuqtalarini PostGIS bilan saralaydi. Keyin umumiy TypeScript algoritmi:

- ikkala taraf dogruzga rozi ekanini;
- vazn, hajm va uzunlikka sig‘ishini;
- kuzov, yuklash usuli, to‘lov va sovutkich haroratini;
- jo‘nash sanalari 24 soatdan uzoq emasligini;
- olish nuqtasi haydovchining ortida 2%dan ko‘p qolmaganini;
- tushirish nuqtasi marshrutda olishdan keyin kelishini tekshiradi.

Qo‘shimcha masofa olish/tushirish nuqtalarining chiziqqacha masofasi ikki barobari bilan taxmin qilinadi. Saralash narx / taxminiy qo‘shimcha km bo‘yicha. Bu real yo‘l detour’i emas, ETA emas va fura uchun yo‘l ruxsati tekshiruvi emas. Yo‘lning ikki tomonini yoki murakkab qayrilmalarni aniq hisoblash uchun routing xizmatiga qo‘shimcha so‘rovlar kerak.

Har moslik so‘rovida eng yangi 200 ta geografik nomzod ichidan 20 ta natija ko‘rsatiladi. Katta bazada bu barcha eng yaxshi nomzodlarni topishga kafolat bermaydi. Keyinchalik SQL scoring, fazoviy viewport so‘rovlari va cursor pagination qo‘shilishi kerak.

Qaytish yuklari truck manzilidan 30 km, boshlang‘ich nuqtasidan 50 km ichidagi taxminiy teskari yo‘nalish nomzodlaridir. Ularga hozirgi sig‘im emas, reysning ajratilgan to‘liq sig‘imi solishtiriladi. Bu hali rezervatsiya yoki kelajak sig‘imining kafolati emas; alohida qaytish reysi va vaqt/harorat/yuklash mosligini tekshirish kerak.

## Auth va vakolat

- Parol `scrypt` bilan tasodifiy salt asosida xeshlanadi; ochiq parol saqlanmaydi.
- Web ro‘yxatdan o‘tishda ism, `+998` telefon va kamida 8 belgili parol olinadi. Bot deep-link orqali aynan shu telefonning Telegram kontaktini tekshiradi va 10 daqiqalik bir martalik kod beradi.
- Tasdiqlash kodi xeshlangan holda saqlanadi, beshta urinish bilan cheklanadi va muvaffaqiyatli ishlatilganda foydalanuvchi yaratish bilan bitta SQL statement ichida sarflanadi.
- Telegram `initData` backendda HMAC-SHA256 va `auth_date` bilan tekshiriladi. `initDataUnsafe` ishonch manbasi sifatida ishlatilmaydi.
- Mini App Telegram ichidan ochilganda Telegram profili avtomatik upsert qilinadi. Brauzerda eskirgan sessiya tokeni bo'lsa, u o'chiriladi va shu ochilishning o'zida imzolangan Telegram `initData` orqali yangi sessiya yaratiladi; foydalanuvchidan qayta login so'ralmaydi. Telefon tasdiqlanmaguncha e'lon yaratish ochilmaydi.
- Qayta ishlatilgan Telegram kirish ma’lumotining amal oynasi 1 soat. WebApp uzoq ochiq qolib sessiya yo‘qolsa qayta ochish kerak.
- Telegram tokeni va Neon ulanishi frontendga kiritilmaydi.
- POST/PATCH/DELETE uchun `Origin` aynan `APP_URL` bo‘lishi va content-type JSON bo‘lishi kerak. Webhook alohida secret header bilan tekshiriladi.
- Telefon umumiy e’lon ro‘yxatida qaytmaydi; tizimga kirgan foydalanuvchi cheklangan kontakt endpointidan oladi.
- Admin flag faqat SQL orqali boshlang‘ich sozlanadi; umumiy profil API’si unga yo‘l bermaydi.
- Ism yoki rol o‘zgarsa tasdiqlangan belgi qaytarib olinadi.
- Bloklangan foydalanuvchining sessiyasi va umumiy ro‘yxatdagi e’lonlari ishlatilmaydi.
- So‘rovlar parameterized SQL orqali bajariladi. Kutilmagan ichki xatolar foydalanuvchiga DB tafsilotlarini chiqarmaydi.
- Auth va kontakt rate limitlari serverless instansiya xotirasida emas, PostgreSQL’da saqlanadi.

Forgot-password, MFA, avtomatik konfliktli hisoblarni birlashtirish, botga qarshi CAPTCHA va hujjat KYC tizimi mavjud emas. Telegram kontakt tasdig‘i telefon egasining shaxsiy yoki yuridik identifikatsiyasi emas. Browser JS sessiya tokeniga kira oladi; XSSga qarshi qat’iy CSP va cookie arxitekturasiga o‘tish katta ishlab chiqarish ishga tushirishidan oldin alohida tekshiriladi.

## GPS va webhook

Haydovchi bitta faol transport e’lonini `tracking_trip` sifatida tanlaydi. Brauzer faqat sahifa oldingi planda turganda 60 soniyalik interval bilan GPS so‘raydi. Backend tanlangan reys, egalik va vaqtni tekshiradi. GPS vaqti 6 soatdan eski yoki 30 soniyadan ko‘p kelajakda bo‘lsa rad etiladi. Kechikkan GPS yangi nuqtani bosib ketmaydi.

Telegram webhook faqat private chat va `live_period` mavjud location’ni qabul qiladi. `edited_message`dan yangilangan koordinata olinadi. User shu Telegram ID bilan kirgan va tracking’ni yoqqan bo‘lishi kerak. Bot boshqa e’lonlarni avtomatik tanlamaydi. Oddiy statik location fon kuzatuvi sifatida ishlatilmaydi.

GPS sakrashini transport tezligi bilan filtrlash, snap-to-road, sensor fusion va marshrut bo‘ylab animatsiya kiritilmagan. GPS rasman “har doim ishlaydi” deb ko‘rsatilmaydi; e’lon tafsilotida timestamp bor. GPS yozuvlarining tarixiy izi saqlanmaydi, faqat oxirgi nuqta saqlanadi.

Bot `/start`dan keyin majburiy kontakt, ism va interaktiv rol tanlash onboardingini, web uchun bir martalik tasdiqlash kodini, Mini App tugmasini, profil/e’lonlar/GPS/yordam callbacklarini va live location’ni qo‘llaydi. `telegram_updates` har bir update ID’ni bir marta ishlaydi; qayta ishlash xato tugasa ID o‘chirilib Telegram retry’iga ruxsat beriladi. Hozir match yoki booking notification worker yo‘q.

## Xarita va routing

Yandex Maps JavaScript API davlat chegaralari va bazaviy xaritani beradi. Foydalanuvchi bergan namuna loyihadagi batafsil ADM0 `MultiPolygon GeoJSON` O‘zbekistonni yashil kontur va yengil shaffof qatlam bilan ajratadi; soddalashtirilgan qo‘lda yozilgan kontur ishlatilmaydi. Bu ma’muriy-huquqiy da’vo emas, faqat vizual ajratishdir.

Tanlangan yuk yoki transport uchun `ymaps3.route` avtomobil marshrutini qaytaradi. Buning uchun JavaScript API kalitidan tashqari **API Получения деталей маршрута** kaliti `VITE_YANDEX_ROUTER_API_KEY`da bo‘lishi kerak. Hozir bu chiziq faqat frontend ko‘rinishi uchun: bazadagi dogruz koridori taxminiy saqlangan route’dan foydalanadi. Router yirik yuk mashinasi gabariti, og‘irlik cheklovi, pullik yo‘l yoki bojxona talablarini hisoblaydi deb da’vo qilinmaydi.

## Oflayn navbat

Navbat user ID bilan ajratilgan. Boshqa foydalanuvchi kirsa avvalgisining amallari yuborilmaydi. Sessiya serverda rad etilsa navbat yuborish to‘xtaydi. Vaqtinchalik tarmoq/server xatosi exponential backoff bilan qaytariladi; 4xx biznes xatosi ko‘rinadigan konfliktga aylanadi. GPS navbatida reysning faqat oxirgi nuqtasi qoladi.

Holat serverda tasdiqlanmasdan optimistik “bajarildi” ko‘rsatilmaydi. Navbatni o‘chirish serverda avval bajarilgan amalni bekor qilmaydi. Tarmoq javobi yo‘qolganda server natijasini qayta o‘qish kerak.

Service Worker faqat o‘z origin’idagi ilova qobig‘i va hashli `/assets/` fayllarini keshlaydi. API javoblari Service Worker’da keshlanmaydi. Ommaviy xarita tayllari oldindan yuklanmaydi. Offline snapshot faqat oxirgi feed, to‘liq kabinet arxivi emas. Brauzer yoki OS storage’ni tozalashi mumkin.

## Katta yuklamaga chiqishdan oldin

Hozir joriy feed 100 tadan offset pagination bilan olinadi. Yangi yozuvlar kelganda pagination oynasi siljishi mumkin; frontend ID bo‘yicha duplikatlarni olib tashlaydi, lekin bu cursor pagination o‘rnini to‘liq bosmaydi. Shaxsiy kabinet oxirgi 200 e’lon/buyurtmani, administrator oxirgi 100 foydalanuvchini ko‘rsatadi.

Tavsiya etiladigan keyingi ishlar: cursor pagination, viewport BBOX qidiruvi, backendda yo‘l geometriyasi va haqiqiy detour, truck-specific routing, managed notification queue, object storage va foto-fiksatsiya, audit log, telefon orqali xavfsiz parol tiklash, kompaniya rollari, kundalik backup/restore amaliyoti, yuklama va real qurilma testlari. Pullik funksiyalar faqat provayder shartnomasi, webhook imzo tekshiruvi, idempotent payment ledger va reconciliation bilan qo‘shiladi.

Muddati tugagan e’lonlar so‘rov vaqtida filtrlanadi, shuning uchun Vercel cron shart emas. `sessions`, `rate_limits`, tarixiy `events` va yopilgan e’lonlar uchun retention/cleanup siyosatini alohida belgilang. Idempotency tarixini oflayn qayta yuborish oynasidan oldin o‘chirmang. Hozir avtomatik ma’lumot o‘chirish ishga tushirilmagan.

## Tekshiruv holati

Foydalanuvchi so‘roviga ko‘ra kutubxonalar o‘rnatilmagan holda kod yozish davom ettirilgan; build, avtomatik test va brauzer sinovi bajarilmagan. Baza sxemasi haqiqiy Neon’da bajarilmagan. Vercel, Telegram va Neon haqiqiy hisoblariga hech narsa deploy qilinmagan. Sinov natijalari haqidagi dastlabki biriktirilgan hujjatlardagi da’volar ushbu yangi kodga tegishli emas.
