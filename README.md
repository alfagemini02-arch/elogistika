# E-Logistika — O‘zbekiston logistika tarmog‘i

Yuk egalari, haydovchilar va dispetcherlar uchun xarita asosidagi veb-ilova va Telegram Mini App. Kodlar GitHub → Vercel orqali joylashga, ma’lumotlar bazasi esa Neon PostgreSQL uchun yozilgan.

**Kompyuterga hech narsa o‘rnatishingiz shart emas.** Quyidagi barcha bosqichlarni brauzerda bajarasiz. Vercel kutubxonalarni o‘z serverida o‘rnatadi va loyihani yig‘adi.

**Tekshiruv holati (2026-12-01):** 36 ta avtomatik test o‘tdi: Maps JS orqali yo‘l geometriyasini olish, koordinata tartibi, eski javobni rad etish, xatodan keyin qayta hisoblash, e’lon oqimi va serverda geometriyani saqlash. Mahalliy yordamchi TypeScript tekshiruvida xato yo‘q; Neon/Dexie tur deklaratsiyalari vaqtinchalik. To‘liq `npm run build`, jonli Yandex/Telegram va PostgreSQL/PostGIS sinovi bu muhitda bajarilmadi. `.github/workflows/verify.yml` CI tekshiruvlarini bajaradi.

## 1. Papkada nima bor?

```text
E-Logistika/
├── api/
│   └── handler.ts       Vercel serverless kirish nuqtasi
├── src/
│   ├── App.tsx          Xarita ekrani, qidiruv, filtrlar, tafsilotlar
│   ├── Map.tsx          Yandex xaritasi, markerlar va avtomobil marshruti
│   ├── Forms.tsx        Kirish, profil, e’lon va taklif shakllari
│   ├── Dashboard.tsx    Reyslar, oflayn navbat va administrator
│   ├── client.ts        API, IndexedDB va oflayn sinxronizatsiya
│   ├── domain.ts        Turlar, tekshiruvlar, dogruz algoritmi
│   ├── demo.ts          Faqat namoyish uchun e’lonlar
│   ├── main.tsx         React kirish nuqtasi
│   └── styles.css       Kompyuter va mobil dizayn
├── public/
│   ├── icon.svg
│   ├── manifest.webmanifest
│   └── sw.js            Ilova fayllarining oflayn keshi
├── scripts/
│   ├── dev.ts           Ixtiyoriy lokal ishlab chiqish serveri
│   └── neon-deploy.mjs  Neon project va migratsiyalar avtomatikasi
├── migrations/
│   ├── 002_telegram_phone_auth.sql  Telefon/Telegram autentifikatsiyasi
│   ├── 003_telegram_role_state.sql  Botdagi interaktiv rol qadami
│   ├── 004_access_and_admin.sql     Parol tiklash va admin panel
│   ├── 005_listing_stops.sql        Ko‘p bekatli e’lonlar
│   ├── 006_close_permissions.sql    E’lonni xavfsiz yopish
│   ├── 007_route_capacity.sql       Yo‘l segmentlari sig‘imi
│   ├── 008_cargo_lots_and_booking_integrity.sql  Yuk partiyalari
│   ├── 009_route_guides.sql         Qo‘lda yo‘nalish nuqtalari
│   ├── 010_read_performance.sql    Qidiruv va reys indekslari
│   └── 011_trip_workflow.sql      Takliflar, faol reys, xabarlar va sozlamalar
├── schema.sql           Neon jadvallari, indekslar va tranzaksiyalar
├── README.md            Ushbu qo‘llanma
├── ARXITEKTURA.md        Ishlash prinsiplari va haqiqiy cheklovlar
├── .env.example         Sozlama nomlari; haqiqiy sirlar yozilmagan
├── .gitignore
├── index.html
├── package.json
├── tsconfig.json
├── vite.config.ts
└── vercel.json
```

Loyiha bitta frontend, bitta serverless API va bitta Neon bazasidan iborat. Alohida Docker, Redis, VPS yoki doimiy Node server kerak emas.

## 2. Neon bazasini yarating

### Avtomatik usul

Repository ichida `.github/workflows/neon-database.yml` mavjud. U `main` pushidan keyin `Verify application` muvaffaqiyatli tugagach GitHub serverida ishlaydi: `elogistika` nomli Neon projectni topadi yoki yaratadi va bajarilmagan SQL migratsiyalarni qo‘llaydi.

1. [Neon Console](https://console.neon.tech/)da hisob oching.
2. Neon’da **Settings → API Keys → Create new API key** orqali `E-Logistika GitHub` nomli API key yarating va darhol nusxalang.
3. GitHub’dagi `alfagemini02-arch/elogistika` repository’ni oching.
4. **Settings → Secrets and variables → Actions → New repository secret**ni bosing.
5. Name: `NEON_API_KEY`; Secret: Neon’dan olingan key. **Add secret**ni bosing.
6. `GITHUB_YUKLASH.cmd`ni yana bir marta bosing. Yangi workflow GitHub’ga tushgach, **Actions → Neon database** avtomatik ishga tushadi.

Keyingi oddiy kod yangilanishlarida workflow ishlaydi, ammo yangi SQL bo‘lmasa bazani o‘zgartirmaydi. Baza strukturasi o‘zgarsa `migrations` papkasiga `002_masalan.sql`, keyin `003_masalan.sql` tartibida yangi migratsiya qo‘shiladi. Production’da bajarilgan eski SQL faylni tahrirlash taqiqlanadi; checksum mos kelmasa workflow xavfsizlik uchun xato bilan to‘xtaydi.

Neon API key’ni `.env`, GitHub kodi yoki chatga yozmang. Uni faqat GitHub Actions Secret’da saqlang. Avtomatika `DATABASE_URL`ni GitHub logiga chiqarmaydi. Neon project yaratilgach, Vercel uchun connection string’ni Neon Console → Connect orqali bir marta olib, Vercel’dagi `DATABASE_URL`ga qo‘shish kerak.

### Qo‘lda usul

1. [Neon konsoli](https://console.neon.tech/)ga kiring va yangi project yarating.
2. PostgreSQL bazasini tanlang. Vercel funksiyangizga yaqin hudud tanlash kechikishni kamaytiradi.
3. Neon ichidagi **SQL Editor**ni oching.
4. Shu papkadagi **schema.sql** faylini oddiy matn muharririda oching. Ichidagi kodni **to‘liq** SQL Editor’ga nusxalang va ishga tushiring.
5. Keyin `migrations` papkasidagi **002–011** fayllarni raqam tartibida bajaring. Mavjud bazaga faqat hali qo‘llanmagan migratsiyalarni yuboring.
6. Fayllar jadvallar, band qilish funksiyalari, PostGIS kengaytmasi va geografik indekslarni yaratadi. Namuna e’lonlar bazaga qo‘shilmaydi.
7. Neon’dagi **Connect** oynasidan PostgreSQL connection string’ni oling. Pooling yoqilgan ulanishni tanlashingiz mumkin. Berilgan `sslmode=require` va boshqa parametrlarni olib tashlamang.

Connection string taxminan quyidagicha ko‘rinadi:

```text
postgresql://USER:PASSWORD@YOUR-HOST/neondb?sslmode=require
```

Bu faqat format namunasi. Neon bergan haqiqiy qiymatni keyin Vercel’dagi `DATABASE_URL`ga kiritasiz. Uni GitHub fayliga yozmang.

`schema.sql`ni qayta bajarish mavjud yozuvlarni o‘chirmaydi. Kelajakdagi jadval o‘zgarishlari uchun alohida migratsiya kerak; `IF NOT EXISTS` eski ustunni avtomatik yangilamaydi.

## 3. Kodlarni GitHub’ga yuklang

1. [GitHub](https://github.com/)da yangi repository yarating. Masalan: `elogistika`.
2. Repository ichida **Add file → Upload files**ni oching.
3. `E-Logistika` papkasining **ichidagi** kod fayllari va `api`, `src`, `public`, `scripts`, `migrations` papkalarini yuklang. `E-Logistika`ni qo‘shimcha tashqi papka sifatida yuklamang.
4. Repository bosh sahifasida `package.json`, `vercel.json`, `index.html` ko‘rinishi kerak.
5. Nuqta bilan boshlanuvchi `.gitignore` va `.env.example` fayllarini ham kiriting. Brauzer ularni tashlab ketsa, **Add file → Create new file** bilan nomini yozib, tarkibini nusxalang.
6. **Commit changes**ni bosing.

GitHub’ga `.env`, haqiqiy tokenlar, `node_modules`, `dist`, `.npm-cache` yoki `.vercel` yuklanmaydi. `.gitignore` Git buyruqlari uchun ishlaydi; brauzer orqali qo‘lda yuklashda bu fayllarni o‘zingiz tanlamang.

## 4. Vercel’ga ulang

1. [Vercel](https://vercel.com/)ga GitHub hisobingiz bilan kiring.
2. **Add New → Project → Import Git Repository** orqali `elogistika`ni tanlang.
3. Quyidagi sozlamalarni tanlang:

| Sozlama | Qiymat |
| --- | --- |
| Framework Preset | Vite |
| Root Directory | Repository ildizi (`./`) |
| Build Command | `npm run build` |
| Output Directory | `dist` |
| Install Command | `npm ci` |
| Node.js Version | 24.x |

`npm run build` Vercel serverida TypeScript tekshiruvi va frontend yig‘ilishini bajaradi. Sizning kompyuteringizda bajarilmaydi. `api/handler.ts` alohida Vercel Function sifatida xizmat qiladi.

### Birinchi deploy

Avval **Environment Variables**ga quyidagini qo‘shing:

| Nomi | Qiymati |
| --- | --- |
| `DATABASE_URL` | Neon’dan olingan haqiqiy connection string |

**Deploy**ni bosing. Vercel sizga `https://SIZNING-LOYIHA.vercel.app` manzilini beradi. Birinchi deploy’da `APP_URL` hali bo‘lmagani sababli yozish va kirish amallari ishlamaydi; bu keyingi qadamda to‘g‘rilanadi.

### Haqiqiy domenni yozish

Project → **Settings → Environment Variables**ga kiring:

| Nomi | Qiymati |
| --- | --- |
| `APP_URL` | Aynan siz ochadigan production domen, masalan `https://e-logistika.vercel.app` |

Oxirida `/` qo‘ymaslik qulay. Vercel bergan **haqiqiy** domenni yozing; yuqoridagi namuna domenni ko‘chirmang.

Keyin **Deployments → oxirgi deploy → Redeploy**ni bosing. Environment Variables o‘zgarganda qayta deploy kerak.

`APP_URL` bir xil origin tekshiruvi uchun ishlatiladi. `https://www...`, `https://...` va preview domenlari bir xil manzil emas. Dastlab faqat bitta production domenidan foydalaning. Preview muhit kerak bo‘lsa, uning `APP_URL` va alohida Neon branch’ini sozlang.

### Barcha sozlamalar

| Nomi | Kerakligi | Izoh |
| --- | --- | --- |
| `DATABASE_URL` | Haqiqiy rejim uchun shart | Faqat backenddagi Neon siri |
| `APP_URL` | Kirish va yozish uchun shart | Saytning aniq HTTPS manzili |
| `TELEGRAM_BOT_TOKEN` | Telegram uchun | BotFather bergan token, faqat backendda |
| `TELEGRAM_WEBHOOK_SECRET` | Telegram uchun | O‘zingiz yaratgan 32–256 belgili tasodifiy maxfiy matn; faqat harf, raqam, `_`, `-` |
| `TELEGRAM_BOT_USERNAME` | Telegram uchun shart | Backend deep-link yaratishi uchun botning `@`siz username’i |
| `ADMIN_USERNAME` | Birinchi admin uchun shart | `/admin` sahifasiga kiradigan login, masalan `admin` |
| `ADMIN_PASSWORD` | Birinchi admin uchun shart | Kamida 12 belgi, kamida bitta harf va raqam qatnashgan boshlang‘ich parol; faqat backendda |
| `ADMIN_NAME` | Tavsiya etiladi | Birinchi bosh administratorning ko'rinadigan ismi |
| `VITE_TELEGRAM_BOT_USERNAME` | Telegram uchun | Botning `@`siz username’i, masalan `elogistika_bot` |
| `VITE_YANDEX_MAPS_API_KEY` | Xarita uchun shart | Yandex Maps JavaScript API 3.0 kaliti; HTTP Referer bilan production domenga cheklang |
| `YANDEX_GEOCODER_API_KEY` | Manzil qidiruvi uchun | Yandex HTTP Geocoder kaliti; `VITE_` qo‘shilmaydi |
| `ENABLE_TEST_LOGIN` | Faqat vaqtinchalik sinov uchun | `true` bo‘lsa `user / 1111` oddiy yuk egasi hisobi ishlaydi; sinovdan keyin o‘chiring |

**`VITE_` bilan boshlangan qiymatlar brauzerga ochiq yuboriladi.** `DATABASE_URL`, bot tokeni yoki webhook secret nomiga hech qachon `VITE_` qo‘shmang. Yandex JavaScript API kaliti brauzerda ishlashi uchun ochiq bo‘ladi, shu sabab uni Yandex kabinetida HTTP Referer bo‘yicha faqat production domeningizga cheklang.

### Vaqtinchalik sinov foydalanuvchisi

1. Vercel → **Settings → Environment Variables** ichida `ENABLE_TEST_LOGIN` nomli qiymat yarating va qiymatini `true` qiling.
2. Qiymatni odatda **Preview** uchun tanlang. Agar aynan Production’da tekshirsangiz, vaqtincha Production Environment’ga ham `true` kiriting va redeploy qiling. `DATABASE_URL` uchun alohida Neon test branch’idan foydalaning.
3. Oddiy kirish oynasida login sifatida `user`, parol sifatida `1111` kiriting. Hisob `Yuk egasi` roli bilan avtomatik yaratiladi.
4. Sinov tugagach `ENABLE_TEST_LOGIN`ni o‘chiring yoki `false` qiling va yana redeploy qiling. Shundan keyin avvalgi sinov sessiyalari ham API tomonidan rad etiladi.

Bu to‘rt xonali parol faqat vaqtinchalik sinov yo‘li uchun. Uni doimiy production kirishi sifatida ochiq qoldirmang.

## 5. Birinchi administrator

1. Vercel Environment Variables’ga `ADMIN_USERNAME`, kamida 12 belgili `ADMIN_PASSWORD` va `ADMIN_NAME`ni kiriting, so‘ng production deployni qayta ishga tushiring.
2. Production domen oxiriga `/admin` qo‘shib oching: masalan `https://e-logistika.vercel.app/admin`.
3. Vercel’da kiritgan login va parol bilan birinchi marta kiring. Server alohida bosh administrator hisobini yaratadi; oddiy foydalanuvchi sessiyasi admin panelda ishlamaydi.
4. **Tizim sozlamalari** bo‘limidan boshqa administratorlarni alohida login va vaqtinchalik parol bilan yarating. Har bir admin o‘z parolini almashtirishi mumkin.

Admin panelda umumiy statistika, foydalanuvchilarni tasdiqlash yoki bloklash, sessiyalarni tugatish, kirishni tiklash, e’lonlarni yopish, kelishuvlarni bekor qilish, shikoyatlar, audit jurnali va Telegram bot sozlamasi mavjud. **Foydalanuvchini tasdiqlashdan oldin hujjatlarni haqiqatan tekshirish administrator vazifasi; hujjatlarni avtomatik tekshirish yozilmagan.**

## 6. Telegram bot va Mini App — terminalsiz

1. Telegram’dagi rasmiy [@BotFather](https://t.me/BotFather)ni oching.
2. `/newbot` orqali bot yarating va tokenni oling.
3. Vercel Environment Variables’ga `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_BOT_USERNAME` va `VITE_TELEGRAM_BOT_USERNAME`ni kiriting. Ikkala username bir xil va `@`siz bo‘lsin. `APP_URL` production HTTPS domen bo‘lsin.
4. Vercel’da **Redeploy** qiling.
5. Saytning `/admin` manzilida administrator hisobingizga kiring.
6. Admin panelda **Tizim sozlamalari → Botni tekshirish va ulash** tugmasini bosing. U webhook, Mini App menyusi, bot buyruqlari va tavsifini sozlaydi. Bot yoki domen almashtirilganda shu amalni qaytaring.
7. BotFather’da `/mybots` orqali botning **Main Mini App** manzilini ham shu production domeniga sozlashingiz mumkin.
8. Bot chatini ochib `/start` yuboring. Bot so‘ragan tugma orqali telefoningizni ulashing, ism-familiyangizni yozing va interaktiv tugmadan rolingizni tanlang. Keyin bosh menyu ochiladi.

Vercel Deployment Protection botning webhook so‘rovlarini to‘smasligi kerak. Telegram ulanadigan production sayt tashqi so‘rovlar uchun ochiq bo‘lsin. Preview domenini webhook uchun ishlatmang.

Mini App bot ichidan ochilsa Telegram `initData` serverda tekshiriladi va Telegram profili avtomatik aniqlanadi. Telefon faqat Telegram’ning **kontaktni ulash** tugmasi orqali tasdiqlanadi; oddiy matn ko‘rinishida yuborilgan raqam qabul qilinmaydi. Bir telefon yoki Telegram allaqachon boshqa profilga ulangan bo‘lsa, xavfsizlik uchun avtomatik birlashtirilmaydi.

Telegram orqali birinchi marta ro‘yxatdan o‘tgan foydalanuvchi profilini yakunlagach, oddiy brauzerdan ham kirishi uchun bir martalik majburiy parol oynasi ochiladi. Parol esdan chiqsa, kirish oynasidagi **Parolni unutdingizmi?** tugmasi 10 daqiqalik kodni faqat shu hisobga ulangan Telegram botga yuboradi; muvaffaqiyatli tiklanganda eski sessiyalar yopiladi.

### Yandex xarita, marshrut va manzil

1. Brauzer xaritasi uchun JavaScript API 3.0 kalitini `VITE_YANDEX_MAPS_API_KEY`ga kiriting. Kalitning HTTP Referer cheklovida production domenini belgilang.
2. Avtomobil yo‘li `ymaps.route` (Maps JavaScript API 2.1) orqali, mavjud `VITE_YANDEX_MAPS_API_KEY` bilan hisoblanadi. Natija v3 xaritada ko‘k chiziq bilan chiziladi. Alohida HTTP Router API kaliti talab qilinmaydi.
3. Manzil qidiruvi uchun **HTTP Geocoder** kalitini serverdagi `YANDEX_GEOCODER_API_KEY`ga kiriting. Server kalitlariga brauzer uchun HTTP Referer cheklovini qo'ymang; provayderning server so'rovlariga mos cheklovlaridan foydalaning.
4. O'zgaruvchilarni saqlab, Vercel'da qayta deploy qiling.

E’lon shaklida avval bekat raqamini, so‘ng shaharni tanlang; xaritada aniq nuqtani belgilang yoki GPS tugmasidan foydalaning. Shahar tanlovi bekat koordinatasini ham yangilaydi. Darvoza va mo‘ljalni alohida yozish mumkin. 2–12 ta bekat tartib bilan saqlanadi. Bekat o‘chirilsa yoki tartibi o‘zgarsa, yuk partiyalarining ortish/tushirish bekatlarini tekshiring.

Marshrut muharririda boshlanish, tugash, oraliq bekatlar va yo‘ldan o‘tish nuqtalari tanlanadi. **Yo‘lni o‘zgartirish** rejimidagi nuqtalar yuk bekati hisoblanmaydi. Maps JS avtomobil yo‘li geometriyasini qaytaradi; nuqta o‘zgarsa eski javob bekor hisoblanadi. Hisoblash muvaffaqiyatsiz bo‘lsa to‘g‘ri chiziq ko‘rsatilmaydi; qayta hisoblash mumkin. E’lon shu yo‘l geometriyasi bilan saqlanadi. Server koordinatalar, hajm, bekatlar tartibi va masofani tekshiradi. Bu yengil avtomobil marshruti; fura gabariti va boshqa yuk tashish cheklovlari avtomatik hisoblanmaydi. Geocoder ishlamasa shahar, xarita va GPS tanlovi qoladi.

### GPS kuzatuvi

1. Haydovchi yoki dispetcher sifatida transport e’lonini yarating.
2. **Reyslarim → E’lonlarim → GPS ulash**ni bosing va brauzer joylashuviga ruxsat bering.
3. Ilova ochiq va oldingi planda turganda koordinata taxminan 60 soniyada yuboriladi.
4. Fon kuzatuvi uchun **shu Telegram hisobida** bot chatiga kiring va Telegram’ning **Jonli joylashuv / Live Location** funksiyasi bilan joylashuv yuboring.
5. Bot faqat `GPS ulash` tanlangan bitta faol reysning koordinatasini yangilaydi.
6. **GPS ulashni to‘xtatish** tugmasi backenddagi ruxsatni ham o‘chiradi. E’lon yopilganda kuzatuv o‘chadi. Telegram’dagi Live Location’ni ham to‘xtating.

GPS ruxsati bo‘lmasa, joylashuv yangilanmaydi. Ilova yopilganda brauzer GPS’i ishlashiga kafolat berilmaydi. Telegram Live Location ishlashi Telegram, telefon ruxsatlari va internetga bog‘liq. E’lon tafsilotida oxirgi GPS vaqti ko‘rsatiladi; eski nuqta jonli deb ko‘rsatilmaydi. Faol e’lon joylashuvi umumiy xaritada ko‘rinishini hisobga oling.

## 7. Loyiha qanday ishlatiladi?

### Yuk egasi

1. Profil rolini **Yuk egasi** qiling.
2. **E’lon berish → Yuk beraman**.
3. Yo‘nalish, vaqt, yuk vazni/hajmi/uzunligi, kuzov, yuklash usuli va to‘lovni kiriting.
4. Xaritaning **Mashinalar** bo‘limidan transport tanlang.
5. **Bog‘lanish** orqali telefonni oling yoki **Yuk taklif qilish**ni bosing.
6. Hamkor tasdiqlagach yuk band qilinadi.
7. Haydovchi **Yukni ortdim**ni bosadi. Yuk yetganda yuk egasi **Yukni qabul qildim**ni bosadi.
8. Yakunlangan reys bo‘yicha hamkorni bir marta baholang.

### Haydovchi

1. Profil rolini **Haydovchi** qiling.
2. **Mashinam bor** e’lonini yarating. Og‘irlik, hajm va uzunlikka **hozir ajratilgan bo‘sh sig‘imni** kiriting; bu avtomobilning to‘liq zavod sig‘imi bo‘lishi shart emas.
3. Qo‘shimcha yuk olishni xohlasangiz **Yo‘l-yo‘lakay qo‘shimcha yuk olaman**ni belgilang.
4. **Yuklar**dan mos e’lonni tanlab **Transport taklif qilish**ni bosing.
5. O‘z transportingizni tanlang. Ikkinchi tomon tasdiqlashi kerak.
6. Tasdiqlanganda uchta o‘lchov ham tegishli segmentlarda band qilinadi. Yetkazish yoki bekor qilishda barcha faol yuklar bo‘yicha sig‘im qayta hisoblanadi.

### Dispetcher

**Dispetcher** roli o‘z hisobiga yuk va transport e’lonlarini joylay oladi. Har e’londa rol ochiq ko‘rsatiladi. Bu versiyada kompaniya ichidagi ko‘p foydalanuvchili jamoalar, xodimlarga huquq taqsimlash va alohida avt park hisobi yo‘q.

### Band qilish qoidasi

- Taklif yuborish sig‘imni band qilmaydi.
- Taklifni faqat qarshi tomon tasdiqlaydi; yuboruvchi o‘z taklifini qabul qila olmaydi.
- Server yuk, transport, egalar, faol holat, muddat, vazn, hajm, uzunlik, kuzov, to‘lov, yuklash usuli va sovutkich haroratini tekshiradi.
- Bir yukni ikki mashinaga tasdiqlashga baza yo‘l qo‘ymaydi.
- Tasdiqlangan, ammo ortilmagan taklifni har ikki tomon bekor qila oladi.
- Ortilgan yukni oddiy tugma bilan bekor qilib bo‘lmaydi; nizo bo‘lsa administratorga murojaat qiling.
- Yetkazishni yuk egasi tasdiqlaydi. Ungacha sig‘im band turadi.
- Shahar nomlari bir xil bo‘lishi shart emas; server koordinatalar, bekatlar ketma-ketligi va jo‘nash vaqti mosligini tekshiradi. Aniq ortish/tushirish vaqtlarini tomonlar kelishadi.

## 8. Ko‘p bekatli yuk va segment sig‘imi

Yuk shaklining ikkinchi qadamida **Yukni bir nechta bekatda ortish yoki tushirish**ni belgilang. Har partiyaga nom, ortish/tushirish bekati, vazn, hajm va uzunlik kiriting. Bitta e’londa 24 tagacha partiya bo‘ladi. Partiyalar bitta transport va bitta kelishuv sifatida band qilinadi; har bir partiyani alohida haydovchiga taqsimlash yo‘q.

Masalan, A–B oralig‘ida 8 tonna tushirilib, B–C oralig‘ida boshqa 8 tonna ortilsa, zarur sig‘im 8 tonna bo‘ladi. Bir vaqtda transportda bo‘ladigan partiyalar yig‘iladi. Hajm va uzunlik ham alohida tekshiriladi. E’lon vazni barcha segmentlar ichidagi eng katta yuklamani bildiradi.

Transportdagi bo‘sh sig‘im eng band segmentga tegishli. Boshqa bo‘sh segmentga mos yuk topilishi mumkin. Server qabul qilish vaqtida sig‘imni qayta tekshiradi: barcha bekatlar ketma-ketligi, 15 km koridor, jo‘nash vaqtlarining 24 soat oralig‘i, kuzov, yuklash, harorat va to‘lov mos bo‘lishi kerak.

Eski e’lonlar saqlanadi: ikki manzil bekatlarga, eski yuk esa bitta partiyaga aylantiriladi. Oldindan qabul qilingan, yangi koridorga mos kelmaydigan buyurtmalar konservativ hisobda butun yo‘nalish sig‘imini band qiladi.

## 9. Oflayn rejim

- Oldin ochilgan ilova fayllari Service Worker’da keshlanadi.
- Oxirgi olingan umumiy e’lonlar IndexedDB’da saqlanadi.
- Reys holatini o‘zgartirish va GPS ma’lumotlari aloqa uzilganda navbatga yoziladi.
- Aloqa qaytsa va ayni foydalanuvchining sessiyasi faol bo‘lsa, navbat ketma-ket yuboriladi.
- Har bir reys amali UUID bilan serverda idempotent bajariladi: javob yo‘qolib qayta yuborilsa, sig‘im ikkinchi marta ayrilmaydi.
- Server rad etgan amal **Reyslarim → Oflayn navbat**da xato matni bilan qoladi. Uni ko‘rib, kerak bo‘lsa navbatdan olib tashlang.
- Yangi e’lon va yangi takliflar oflayn saqlanmaydi. Serverga yetmagan amal “bajarildi” deb ko‘rsatilmaydi.
- Xaritani to‘liq oflayn ko‘rish, koridor tayllarini oldindan yuklash va foto navbati yo‘q. OSM ommaviy tayllarini ommaviy yuklash ataylab yozilmagan.
- Birinchi ochilish internet talab qiladi. Brauzer keshni tozalasa yoki IndexedDB ishlamasa, oflayn imkoniyatlar kamayadi.

## 10. Qaysi imkoniyatlar yozilgan, qaysilari ulanmagan?

Bu jadval kod holatini bildiradi, testdan o‘tganlikni emas.

| Imkoniyat | Holat |
| --- | --- |
| Yandex xarita, markerlar, davlat chegaralari va O‘zbekiston ajratilishi | Yozilgan |
| Xaritadagi yo‘nalish | Maps JS ichki avtomobil marshruti; mavjud xarita kaliti ishlatiladi |
| Mobil pastki panel, kompyuter paneli, tungi rejim | Yozilgan |
| Qidiruv, tezkor/kengaytirilgan filtr, saqlangan e’lonlar | Yozilgan |
| Telefon/parol, Telegram bot kodi va Mini App avtomatik kirishi | Yozilgan; haqiqiy botda sinalmagan |
| Profil va uch rol | Yozilgan |
| Neon bazaga e’lon yaratish, ko‘rish, yopish | Yozilgan |
| Taklif, ikki tomonlama tasdiq, ortish, yetkazish, bekor qilish | Yozilgan |
| Ko‘p bekat, yuk partiyalari va segment sig‘imi | 008 migratsiya va frontendda yozilgan |
| Noto'g'ri marshrutni yo'l ustidagi nuqtalar bilan tuzatish | 009 migratsiya, interaktiv xarita va server tekshiruvida yozilgan |
| Sig‘imni atomar hisoblash va takroriy so‘rovdan himoya | SQL funksiyalarida yozilgan |
| PostGIS koridor qidiruvi va dogruz saralash | Yozilgan; og‘ish taxminiy, yo‘l bo‘yicha aniq detour emas |
| Qaytish yuklari | Geografik nomzodlar; yangi reys va kelishuv kerak |
| GPS: ochiq ilova va Telegram Live Location | Yozilgan; real qurilmada sinalmagan |
| Reys yakunida baholash | Yozilgan |
| Shikoyatlar va administrator | Yozilgan |
| Administrator panelidan Telegram webhook sozlash | Yozilgan |
| IndexedDB navbat va ilova keshi | Yozilgan; to‘liq oflayn xarita emas |
| Ovozli e’lonni AI orqali ajratish | Kiritilmagan |
| Rasm yuklash va foto-fiksatsiya | Kiritilmagan; object storage kerak |
| Telegram guruhlaridan parser | Kiritilmagan |
| Mos yuk haqida avtomatik Telegram push | Kiritilmagan; delivery queue/worker kerak |
| Click, Payme, Uzum, escrow, pullik obuna, Boost | Kiritilmagan; provayder shartnomasi va integratsiya kerak |
| Elektron TTN va ishonchnoma, B2B hisobotlar | Kiritilmagan |
| PMTiles, oflayn koridor tayllari, Valhalla truck-routing | Kiritilmagan |
| Telegram kodi bilan parolni tiklash | Yozilgan |
| MFA | Kiritilmagan |
| KYC hujjatlarini avtomatik tekshirish | Kiritilmagan; administrator tasdig‘i mavjud |

Hujjatlardagi pullik tariflar, 500 foydalanuvchilik marketing rejasi va daromad taxminlari biznes g‘oyalari sifatida ko‘rilgan. Ular ishlayotgan mahsulot natijasi yoki avtomatik to‘lov funksiyasi sifatida yozilmagan.

## 11. Ko‘p uchraydigan sozlama xatolari

| Xabar / holat | Nima qilish kerak |
| --- | --- |
| Demo ma’lumotlar ko‘rinmoqda | `DATABASE_URL` production muhitiga qo‘shilganini tekshiring va Redeploy qiling |
| `APP_URL sozlanmagan` | Aniq production URL’ni kiriting va Redeploy qiling |
| `So‘rov manbasi ruxsat etilmagan` | Brauzerdagi domen `APP_URL` bilan aynan bir xil bo‘lsin |
| Serverda xatolik | Vercel Function Logs’ni oching va Neon’da `schema.sql` hamda `002–011` migratsiyalari bajarilganini tekshiring |
| `relation ... does not exist` | Boshqa Neon database/branch’ga ulanmadingizmi? Sxemani aynan ulangan bazada bajaring |
| `function st_... does not exist` | `schema.sql`ning PostGIS qismini ham bajaring |
| Build xatosi | Vercel Build Logs’dagi birinchi xato va uning atrofidagi matnni yuboring |
| Telegram imzosi / sessiyasi noto‘g‘ri | Bot tokeni to‘g‘ri botniki ekanini tekshiring, Mini App’ni to‘liq yopib qayta oching |
| Telegram webhook ishlamaydi | Secret mosligi, HTTPS domen va Vercel Deployment Protection’ni tekshiring; admin tugmasini qayta bosing |
| Bot `/start`ga javob bermaydi | `TELEGRAM_BOT_USERNAME`, token va secret Production’da ekanini, so‘ng admin paneldagi ulash tugmasi bosilganini tekshiring |
| Xarita ko‘rinmaydi | JavaScript API kaliti, HTTP Referer, internet va brauzer himoyasini tekshiring |
| Yo'nalish chizilmaydi | Kamida ikkita alohida bekat belgilang; xarita ko'rinmasa `VITE_YANDEX_MAPS_API_KEY` va domen cheklovini tekshiring |
| `YANDEX_GEOCODER_API_KEY` | Manzil qidiruvi uchun | Yandex HTTP Geocoder kaliti; `VITE_` qo‘shilmaydi |
| Dogruz topilmaydi | Sig‘im, uzunlik, kuzov, loading, payment, harorat, 24 soatlik vaqt oralig‘i, 15 km koridor va yo‘nalish tartibini tekshiring |
| Parol unutilgan | Kirish oynasidagi “Parolni unutdingizmi?” orqali Telegram botga yuborilgan 6 xonali koddan foydalaning |

Xato yuborishda token, parol va `DATABASE_URL`ni yashiring. Xato matni, qaysi tugma bosilgani va Vercel build yoki function logi kifoya.

## 12. Keyingi yangilash

GitHub’da kerakli faylni almashtirib commit qilsangiz, Vercel avtomatik yangi deploy boshlaydi. Faqat frontend o‘zgarsa Neon SQL’ni qayta bajarish shart emas. Baza strukturasi o‘zgarsa migratsiyani alohida bajaring. Environment Variables o‘zgarsa Redeploy qiling.

`package-lock.json`ni kod bilan birga GitHub’ga yuboring. GitHub Actions va Vercel kutubxonalarni `npm ci` orqali shu ro‘yxat asosida oladi. `GITHUB_YUKLASH.cmd` GitHub’da bor, lokal nusxada yo‘q fayllarni saqlaydi.

### Production deploy tartibi

1. GitHub Actions Secrets’da `NEON_MIGRATION_DATABASE_URL` sifatida kerakli Neon branch’ning migratsiya ulanishini bering. Avvaldan ishlatilgan `NEON_API_KEY` usuli ham ishlaydi. Vercel ilovasi uchun shu bazaga cheklangan vakolatli pooled ulanishni alohida sozlash mumkin.
2. Production avtomatik deployini migratsiyadan keyinga o‘tkazish uchun GitHub Actions Secrets’ga `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`ni kiriting va Actions Variables’da `VERCEL_DEPLOY_AFTER_MIGRATION=true` yarating. Vercel Git integratsiyasida `main` uchun parallel avtomatik production deployni o‘chiring. Preview’ni Git orqali yaratish mumkin.
3. **Verify application → Neon database → Vercel deploy** natijalarini tekshiring. `/api?action=health` asosiy sxemani tekshiradi. Vercel logida sekin yoki 5xx javoblar uchun so‘rov vaqti va javob hajmi yoziladi.

### E’lon yaratish

1. **Yo‘nalish.** Yuk yoki transportni tanlang. Nomi, jo‘nash vaqti, boshlanish va manzilni kiriting. Zarur bo‘lsa oraliq bekat yoki yo‘lni burish nuqtasini qo‘shing.
2. **Yuk yoki transport.** Vazn, hajm, uzunlik, kuzov va transport turini tekshiring. Sovutkich uchun harorat oralig‘ini kiriting. Yuk partiyalari, yuklash usuli, davlat raqami va qo‘shimcha yuk tanlovi zaruratga qarab ishlatiladi.
3. **To‘lov va tekshirish.** Yo‘nalish, masofa va profil telefonini tekshiring. To‘lov turi va muddatini belgilang. Kelishiladigan narxni bo‘sh qoldirish mumkin. Izoh va shoshilinchlik ixtiyoriy.

### Taklif va faol reys

1. E’lonni oching va **Narxli taklif yuborish** orqali summa, to‘lov muddati va ortish vaqtini kiriting. Taklif 12 soatgacha yoki ortish oynasi tugaguncha amal qiladi. Ikkinchi tomon qabul qilishi yoki qarshi taklif yuborishi mumkin.
2. **Reyslarim** kartasida kelishilgan narx, navbatdagi amal va hamkor kontakti ko‘rinadi. Ombor yo‘riqnomasi va qabul qiluvchi kontakti faol kelishuv ishtirokchilariga ochiladi. Xaritada e’lonni yaratishda tanlangan pin umumiy marshrut uchun ko‘rinishi mumkin. Maxfiy darvoza va telefonni tegishli yopiq maydonlarga yozing.
3. Yuk egasi yetkazishni o‘zi tasdiqlashi yoki qabul qiluvchiga 30 daqiqalik olti xonali kod berishi mumkin. Haydovchi kodni reys kartasida kiritadi. Qisman qabul, shikast va qabul qiluvchi yo‘qligini qayd qilish mumkin. Rasm yuklashdan oldin brauzer uni kichraytiradi. To‘lovni olganini haydovchi qayd qiladi. Pul o‘tkazmasi tomonlarning o‘z to‘lov usulida bajariladi.
4. **E’lonlarim** orqali mashinani saqlang, e’lonni nusxalang yoki qaytish reysini tayyorlang. Qaytish sanasi yangi qoralamada tekshiriladi. **Profil → Mashina va xabarnomalar** bo‘limida mos yo‘nalish xabarini yoqing yoki o‘chiring.
5. Vercel Production muhitiga serverdagi `CRON_SECRET` uchun uzun tasodifiy qiymat kiriting. Mavjud Telegram bot sozlamalari saqlanadi. Xabarnomalar voqea bo‘lganda yuborishga uriniladi. Vaqtinchalik xatolar uchun kunlik qayta urinish ishlaydi. Qabul qiluvchi botga oldin /start yuborgan bo‘lishi kerak.
6. **Admin → E’lonlardan haqiqiy reysgacha** bo‘limi birinchi narxli taklifgacha vaqt, yuk ortishgacha yetgan e’lonlar ulushi va bekor qilish sabablarini hisoblaydi.

## OSRM marshrut variantlari

E’lonning birinchi qadamida A va B markerlarini xaritada belgilang yoki sudrang. «Yo‘lni o‘zgartirish» orqali 5 tagacha burilish nuqtasi qo‘shing. Oldingi e’lonlardagi ko‘proq nuqtalar o‘qiladi va tahrirlanadi. Ikki nuqtali marshrutda OSRM mavjud bo‘lsa uchtagacha variant qaytaradi. Oraliq nuqtalar bilan shu nuqtalardan o‘tadigan bitta yo‘l hisoblanadi. Kerakli chiziq yoki masofa tugmasini bosing. Faol yo‘l ko‘k rangda ko‘rinadi va e’lon bilan saqlanadi.

Server uchun ixtiyoriy `ROUTING_BASE_URL` standart qiymati `https://router.project-osrm.org`. O‘z OSRM serveringiz bo‘lsa, HTTPS manzilini shu o‘zgaruvchiga kiriting. Ommaviy xizmatning mavjudligi va cheklovlari tashqi xizmatga bog‘liq. E’lon yaratishda marshrut avtomatik OSRM orqali hisoblanadi. Xarita Yandex JavaScript API orqali ko‘rsatiladi.

Yo‘l keshi har bir server nusxasida 24 soatgacha, 200 yozuv va 16 MB bilan cheklangan. Vercel yangi nusxa ishga tushirganda kesh qayta to‘ladi. Tanlangan OSRM masofasi, geometriyasi, nuqtalari va foydalanuvchisi server imzosi bilan bir soatga tasdiqlanadi. Ixtiyoriy `ROUTING_SIGNING_SECRET` berilishi mumkin. Aks holda server `DATABASE_URL` qiymatini imzolash kaliti sifatida ishlatadi. Bu qiymat brauzerga yuborilmaydi. Tasdiq eskirsa, birinchi qadamdagi «Qayta hisoblash»ni bosing.

OSRM driving marshruti avtomobil yo‘llarini hisoblaydi. Yuk mashinasining balandligi, o‘q og‘irligi va ruxsatnomalarini safar oldidan tekshiring.

## Rasmiy manbalar

- [Vite loyihasi va api papkasini Vercel’da ishlatish](https://vercel.com/docs/frameworks/frontend/vite)
- [Neon serverless driver](https://neon.com/docs/serverless/serverless-driver)
- [Neon PostGIS kengaytmasi](https://neon.com/docs/extensions/postgis)
- [Telegram Mini App ma’lumotlarini tekshirish](https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app)
- [Telegram Bot API](https://core.telegram.org/bots/api)
- [Yandex Maps JavaScript API](https://yandex.ru/maps-api/docs/js-api/)

Texnik arxitektura va chegaralar: **ARXITEKTURA.md**.

## 2026-11-30 yangilanishini ulash

1. Kodlarni `GITHUB_YUKLASH.cmd` orqali repositoryga yuboring. Yangi `server`, `tests` papkalari va `.github/workflows/verify.yml` ham yuborilsin.
2. GitHub Actions'da **Verify application** tugashini kuting. U TypeScript/build, avtomatik testlar va alohida PostGIS bazasidagi SQL sinovini bajaradi.
3. Tekshiruv muvaffaqiyatli tugagach **Neon database** bajarilmagan 005-009 migratsiyalarni qo'llaydi. Mavjud migratsiyalarni tahrirlamang.
4. Vercel'da xarita kalitini, manzil qidiruvi kerak bo'lsa Geocoder kalitini sozlang va migratsiyadan keyin qayta deploy qiling. Shu push uchun Vercel avtomatik deployi bazadan oldin tugashi mumkin; yangi ustunlar yetishmaganda API migratsiya zarurligini bildiradi.
5. Haqiqiy hisobda kirish, uch bekatli e’lon, qarshi tomon tasdig‘i, yetkazish va admin yopish amallarini sinang.

Bu sessiyada GitHub’ga yuborish, production migratsiya yoki Vercel deploy bajarilmagan. Joriy ish holati: `AUDIT_HOLATI.md`.
