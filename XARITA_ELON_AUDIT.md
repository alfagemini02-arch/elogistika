# Xarita va e'lon yaratish auditi — 2026-11-30

## Tuzatilgan asosiy sabab

E'lon yaratish oqimi Yandex Router API'ga majburiy bog'langan edi. Router kaliti mavjud bo'lmaganda marshrut preview va e'lonni saqlash to'xtardi. Bu loyiha talabiga mos emas edi.

Endi yo'nalish:

1. bekatlar va qo'shimcha yo'nalish nuqtalaridan tuziladi;
2. Yandex xaritasida `LineString` sifatida darhol chiziladi;
3. masofa koordinatalar oralig'idan taxminiy hisoblanadi;
4. serverda xuddi shu usul bilan qayta hisoblanib e'lon bilan saqlanadi.

`YANDEX_ROUTER_API_KEY`, `route-preview` va tashqi Router so'rovi olib tashlandi. Faqat xaritani ko'rsatish uchun `VITE_YANDEX_MAPS_API_KEY` qoladi. Manzil matni bo'yicha qidiruv ishlatilsa `YANDEX_GEOCODER_API_KEY` kerak bo'ladi; xaritani bosib nuqta tanlash, shahar ro'yxati va GPS undan mustaqil ishlaydi.

## E'lon kartochkasi va forma tuzatishlari

- Eski asinxron marshrut javobining yangi nuqtalarga qo'llanish xavfi yo'qoldi.
- Bekat o'chirilganda yuk partiyalari yo'qolmaydi; bog'lanmagan ortish/tushirish bekatini qayta tanlash so'raladi.
- Draft faqat tanilgan va mos turdagi qiymatlarni tiklaydi.
- Sana, sig'im, narx va to'lov maydonlari tegishli bosqichda tekshiriladi.
- Takroriy saqlash bloklanadi.
- Haydovchi uchun boshlang'ich transport sig'imi mos qiymatlardan boshlanadi.
- Mobil ekranda xarita boshqaruvlari, tugmalar va sig'im maydonlari moslashtirilgan.
- E'lon tafsilotida masofa va yo'nalish taxminiy ekani aniq ko'rsatiladi.

## Muhim cheklov

API'siz chizilgan chiziq avtomobil yo'liga o'z-o'zidan yopishmaydi. Foydalanuvchi **Yo'lni o'zgartirish** rejimida mashina o'tishi kerak bo'lgan yo'l bo'ylab qo'shimcha nuqtalar qo'yadi. Masofa ham shu chiziq bo'yicha taxminiy hisoblanadi. Kelajakda yo'lga avtomatik moslash yoki yuk mashinasi gabaritlarini hisobga olish kerak bo'lsa, alohida routing xizmati yoki o'z routing serveri talab etiladi.

## Deploy

Neon migratsiyasi kerak emas. Kodni repositoryga yuborish va Vercel qayta deployi yetarli. Vercel'dagi eski `YANDEX_ROUTER_API_KEY` endi ishlatilmaydi va xohlansa o'chirilishi mumkin.
