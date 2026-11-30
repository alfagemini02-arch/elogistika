# Audit tuzatishlari — davom ettirish holati

Sana: 2026-11-30. Ish mavjud loyiha papkasida davom ettirildi. GitHub/Vercel/Neon production o'zgartirilmadi.

## Kodga kiritildi

- Frontend va API e’lon sxemalari birlashtirildi: `src/domain.ts`.
- 2–12 ta bekat, 1–24 ta yuk partiyasi; indeks va sig‘im yig‘indisi serverda tekshiriladi.
- `008_cargo_lots_and_booking_integrity.sql`: segment sig‘imi, eski e’lonlarni moslash, eski buyurtma sig‘imini saqlash, qayta hisoblash, yagona satr qulf tartibi.
- Qarshi tomon qabul qilishi, vaqt/marshrut/telefon/jihoz tekshiruvi, yetkazish va bekor qilish cheklovlari saqlandi.
- Admin yopishi va bekor qilishi audit yozuvi bilan bir tranzaksiyaga o‘tkazildi.
- Yo'nalish bekatlar va qo'shimcha nuqtalardan xaritaning o'zida chiziladi; alohida Router API talab qilinmaydi. HTTP Geocoder faqat manzil qidiruvi uchun qoladi.
- Shahar tanlovi bekat koordinatasini yangilaydi. GPS kechikkan javobi boshqa bekatni o‘zgartirmaydi. Eski marshrut javobi yangi bekatlar ustiga yozilmaydi.
- Yuk partiyalari shakli, bekatlar/mo‘ljallar/partiyalar tafsiloti, mobil va tungi ranglar moslandi.
- Haqiqiy feed uchun takroriy frontend filtri olib tashlandi. Qo‘shimcha yuklangan natijalar keyingi yangilanishda saqlanadi; limit 1000, filtr bo‘yicha kesh ajratilgan.
- O‘rnatish hujjatlari va CI tekshiruvlari yangilandi.
- Vercel logidagi `ERR_MODULE_NOT_FOUND: /var/task/src/domain.ts` xatosi tuzatildi: serverning barcha mahalliy runtime importlari `.js` manzillariga o‘tkazildi va alohida NodeNext tekshiruvi qo‘shildi.
- Bosh sahifa xarita holatida ochiladi. Telegram profilini yakunlagan foydalanuvchi ham avtomatik ravishda profil sahifasiga o‘tkazilmaydi.
- Telegram 6.0 da qo‘llanmaydigan vertikal swipe chaqiruvi olib tashlandi; u faqat Mini App 7.7+ bo‘lsa ishlaydi.
- To‘g‘ri chiziqli marshrut fallbacki yangi e’lonlarda taqiqlandi. Marshrut muharriri Yandex `driving` yo‘lini avtomatik ko‘rsatadi, har ikki nuqta orasiga oraliq bekat qo‘shadi; server yo‘l marshrutini ololmasa e’lon saqlanmaydi.
- Noto'g'ri avtomatik yo'lni tuzatish uchun bekatdan alohida yo'nalish nuqtalari qo'shildi. Foydalanuvchi bekatlar oralig'ini tanlaydi va kerakli yo'l ustiga bosadi; nuqta xaritada ko'chiriladi yoki o'chiriladi, lekin yuk ortish/tushirish hamda sig'im hisobiga kirmaydi. `009_route_guides.sql` ularni saqlaydi.

## Bajarilgan tekshiruv

`LOCAL_NODE_MODULES` orqali shu kompyuterdagi mavjud TypeScript/Zod paketlaridan foydalanildi.

- `npm test`: 30 ta test, 30 tasi muvaffaqiyatli. Server importlari, `config`, demo `listings`, API'siz yo'nalish va e'lonni saqlash oqimi ham tekshirildi.
- `node scripts/check-local.cjs`: 0 diagnostika. Bu yordamchi tekshiruv; Neon/Dexie uchun stub deklaratsiyalari bor, to‘liq dependency/build tekshiruvi emas.
- `npm run build`: mahalliy paketlar o‘rnatilmagani sababli `tsc is not recognized` xatosi bilan to‘xtadi; build tayyorlanmadi.
- `npm install --ignore-scripts --no-audit --no-fund --fetch-retries=0 --fetch-timeout=20000`: `ENOTFOUND registry.npmjs.org`. Paket o‘rnatish va lockfile yaratish amalga oshmadi.
- Yo'nalish nuqtalari uchun yangi 15-test yozildi. Joriy bosqichda `node_modules/typescript` yo'qligi sababli to'liq test qayta ishga tushmadi; server `.ts` fayllari Node 24 sintaksis tekshiruvidan, TSX/CSS esa statik juftlik va UTF-8 tekshiruvidan o'tdi.

## Bajarilmagan tekshiruvlar

To‘liq `npm run build`, brauzerda ishlash, PostgreSQL/PostGIS migratsiya va tranzaksiya sinovlari, parallel booking yuklamasi, haqiqiy Telegram/Yandex integratsiyasi. Ular muvaffaqiyatli o‘tdi degan da’vo yo‘q.

`tests/booking-regression.sql` izolyatsiyalangan bazada sig‘im, ketma-ket yuklar, idempotentlik, vakolatlar, yopish va eski buyurtmalarni tekshirish uchun yozildi. `.github/workflows/verify.yml` toza PostGIS bazasida uni ishga tushiradi. CI hali ushbu sessiyada ishga tushirilmagan.

## Ishga tushirishda zarur

1. Internet ishlaydigan muhitda paketlarni o‘rnating, test va buildni bajaring; lockfile’ni saqlang.
2. Yangi fayllar bilan kodni repositoryga yuboring; `Verify application` natijasini tekshiring.
3. `Neon database` orqali bajarilmagan 005-009 migratsiyalar qo'llansin. Eski 001-008 fayllar o'zgartirilmagan.
4. Vercel'da manzil qidiruvi kerak bo'lsa `YANDEX_GEOCODER_API_KEY`ni kiriting. `VITE_YANDEX_MAPS_API_KEY` brauzer xaritasi uchun qoladi; Router kaliti kerak emas.
5. Migratsiyadan keyin Vercel qayta deployi va haqiqiy hisoblarda yakuniy sinov kerak.

## Cheklovlar

Partiyalar bir transportga bitta booking sifatida beriladi; alohida tashuvchilarga bo'lib berish yoki partiya bo'yicha qisman yetkazish holati yo'q. Yo'nalish xaritada qo'lda belgilangan nuqtalar bo'yicha chiziladi va avtomobil yo'liga avtomatik yopishmaydi. O'zini kesuvchi yoki yopiq qaytish yo'llari uchun segment proyeksiyasi alohida rivojlantirilishi kerak. Production deploy bu vazifada amalga oshirilmadi.
