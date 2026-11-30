# Xarita va e’lon yaratish auditi — 2026-11-30

## Asosiy sabab

Brauzerdagi `VITE_YANDEX_MAPS_API_KEY` Router API uchun ham yuborilgan. Yandex bu so‘rovga 401 qaytargan. Serverdagi `ROUTING_UNAVAILABLE` xabari esa umumiy `UNAVAILABLE` qidiruviga tushib, noto‘g‘ri 409 qaytargan. Avtomatik hisoblash haqiqiy xatoni umumiy matn bilan almashtirib yuborgan.

Oldingi xarita loader tuzatishi kalitni takror o‘rnatishni bartaraf etgan, ammo Router xizmatiga ruxsat masalasini hal qilmagan.

## Kodda tuzatilgan holatlar

| Muammo | Tuzatish |
| --- | --- |
| Xarita kaliti bilan Router so‘rovi | Brauzerdagi routing olib tashlandi. Preview va e’lon saqlash serverdagi `requiredRoad` orqali bir xil tekshiriladi. |
| Router xatosi 409 bo‘lib chiqishi | Provider xatolari alohida turlanadi: sozlanmagan, ruxsat, limit, yo‘l topilmagan, server yoki tarmoq. 503/422 to‘g‘ri qaytariladi. |
| Domen cheklovi server so‘rovida mos kelmasligi | `Referer` serverning `APP_URL` manzilidan olinadi; kalit javobga yoki logga chiqarilmaydi. |
| Xato yashirilishi va qayta-qayta so‘rov yuborish | Haqiqiy sabab ko‘rsatiladi. Kalit/ruxsat/limit xatosidan keyin avtomatik so‘rovlar to‘xtaydi; qo‘lda qayta tekshirish mavjud. |
| Eski marshrut javobi yangi nuqtalarni tayyor deb belgilashi | So‘rov bekor qilinadi, natijaning versiyasi va nuqtalar kaliti tekshiriladi. |
| Oraliq bekatlar tekshirilmasligi | Yandex javobidagi har bir segmentning boshlanish va tugash nuqtasi tekshiriladi. |
| GPS yoki qidiruv natijasi boshqa tanlovga qo‘llanishi | Natija joriy tanlovga mosligi tekshiriladi; eski qidiruvlar bekor qilinadi. |
| Modal callback o‘zgarganda xarita qayta yopilib ochilishi | Dialog hayot sikli callback yangilanishidan ajratildi. |
| Bekat o‘chirilganda barcha yuk partiyalari yo‘qolishi | Partiyalar saqlanadi, yo‘qolgan bekat -1 bilan belgilanadi va qayta tanlash so‘raladi. |
| Draft noto‘g‘ri turdagi qiymatlarni tiklashi | Faqat tanilgan va mos turdagi maydonlar tiklanadi; tugallanmagan partiyalar ham draftda saqlanadi. |
| Eskirgan sana va texnik JSON xatolari | Sana oldindan tekshiriladi; tekshiruv xatolari o‘zbekcha maydon nomlari bilan chiqadi. |
| Narx bosqichidan oldin narx/to‘lov tekshirilishi | Yuk tafsilotlari bosqichida keyingi bosqichning to‘lov maydonlari tekshirilmaydi. Yakuniy saqlashda hammasi tekshiriladi. |
| Takroriy saqlash va saqlash paytida tahrirlash | Darhol ishlaydigan submit blokirovkasi va disabled fieldset qo‘shildi. |
| Haydovchiga yukning boshlang‘ich sig‘imi qo‘yilishi | Haydovchi uchun 20 t / 86 m³ / 13.6 m va fura qiymatlari qo‘yildi; foydalanuvchi o‘zgartirishi mumkin. |
| Mobil formadagi boshqaruv qulayligi | Xarita zoom/barcha bekatlar tugmalari, yuklash holati va qayta urinish, 44px tugmalar, tor ekranda sig‘im maydonlari bir ustun qilindi. |
| Administrator kalitning ishlashini bilolmasligi | Admin → Tizim sozlamalari → “Marshrut xizmatini tekshirish” qo‘shildi. Faqat admin sessiyasi bilan serverdan haqiqiy test so‘rovi bajariladi. |

## Deployda zarur sozlama

Kod faol Router obunasini yoki kalitini yaratmaydi. Hozirgi Vercel qiymatlari va Yandex kabinetidagi ruxsatlar bu muhitdan tekshirilmagan.

1. Yandex Developer Dashboard’da **Router API** uchun ruxsati faol kalit bo‘lsin. JavaScript xarita kalitini shunchaki nusxalash yetarli emas.
2. Vercel → Project → Settings → Environment Variables: `YANDEX_ROUTER_API_KEY` server o‘zgaruvchisiga shu kalitni kiriting. Production muhitini tanlang; Preview ishlatilsa uning sozlamalarini ham moslang.
3. `VITE_YANDEX_MAPS_API_KEY` — faqat xarita uchun. `YANDEX_GEOCODER_API_KEY` — manzil qidirish uchun. `APP_URL=https://elogistika.vercel.app` — ushbu production domeni uchun.
4. Router kalitining domen/IP cheklovlarini ushbu ilova va server so‘rovlariga moslang. Domen cheklovi ishlatilsa `elogistika.vercel.app` ruxsatda bo‘lsin. Kalit faollashuvi va cheklov yangilanishi Yandex hujjatiga ko‘ra 15 daqiqagacha davom etishi mumkin.
5. Kodni yuboring, qayta deploy qiling. Admin’dagi marshrut testini bajaring. Natija muvaffaqiyatli bo‘lgach haqiqiy hisob bilan e’lon yarating.

Bu o‘zgarishlar uchun Neon migratsiyasi yo‘q.

## Tekshiruv va cheklovlar

- 36 avtomatik test: domen qoidalari, API xato kodlari, autentifikatsiya, admin diagnostika, React/jsdom’da uch bosqichli forma, takroriy submit, eski marshrut javobi, modal hayot sikli.
- Frontend va server mahalliy TypeScript tekshiruvi: 0 diagnostika. Neon va Dexie turlari bu tekshiruvda placeholder; bu to‘liq `npm run build` o‘rnini bosmaydi.
- `npm install` registry.npmjs.org uchun ENOTFOUND bilan tugadi. To‘liq production build ushbu sessiyada bajarilmadi. GitHub Verify application workflow `npm test` va `npm run build` bajaradi.
- jsdom testlarida Yandex va ma’lumotlar bazasi javoblari nazorat qilinadigan maketlar. Jonli Yandex, haqiqiy Neon yozuvi, Telegram WebView va telefon ekranidagi vizual sinov hali bajarilmagan.
- Audit aynan xarita, marshrut, e’lon yaratish va ularga tegishli API/admin oqimiga qaratilgan; butun tizim xavfsizligi va barcha ekranlar tekshirildi degan xulosa emas.
- Marshrut hozir `mode=driving` bilan quriladi. Yuk mashinasining vazn, balandlik, o‘q yuklamasi va maxsus yo‘l cheklovlariga mos marshrutlash uchun alohida transport parametrlari va truck routing integratsiyasi kerak.

## Rasmiy hujjatlar

- https://yandex.com/maps-api/docs/router-api/quickstart.html
- https://yandex.com/maps-api/docs/router-api/response.html
- https://yandex.com/maps-api/docs/router-api/limit.html
