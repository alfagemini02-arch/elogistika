# Xarita va e’lon yaratish auditi — 2026-12-01

## Asosiy sabablar va tuzatishlar

- `drawnRoute` faqat bekatlarni to‘g‘ri chiziq bilan ulagan. Endi `yandexRoute.ts` Maps JavaScript API 2.1 ichki `route` funksiyasidan avtomobil yo‘li geometriyasini oladi. Mavjud `VITE_YANDEX_MAPS_API_KEY` ishlatiladi; alohida Router kaliti yoki `route-preview` kerak emas.
- Oq va ko‘k stroke qatlamlari o‘rniga bitta 6 px ko‘k stroke ishlatiladi — muharrirda ham, asosiy xaritada ham.
- Marker uchun alohida koordinata wrapperi va markazga nisbatan `translate(-50%, -50%)` berildi. Tugma hover/rotation koordinata tayanchini siljitmaydi.
- Manzil inputidagi `width:0` olib tashlandi. “Qayerdan / Qayerga” kartochkalari, to‘liq enli manzil, har bekat uchun shahar tanlash va xaritada ko‘rsatish tugmasi mavjud. Kichik ekranda tartiblash tugmalari alohida qatorga tushadi.
- Server brauzer qaytargan yo‘l geometriyasini saqlaydi. Hajm, koordinata, boshlanish/tugash va oraliq bekatlar ketma-ketligi tekshiriladi; masofa serverda qayta hisoblanadi.
- Hisoblash tugamaguncha keyingi bosqichga o‘tilmaydi. Eski koordinatalarga kelgan kechikkan javob rad etiladi. Xatoda to‘g‘ri chiziq chizilmaydi, qayta hisoblash mavjud.
- Eski taxminiy e’lon asosiy xaritada tanlanganda yo‘l geometriyasi qayta hisoblanadi; bazadagi tarixiy yozuv o‘zgarmaydi.

## Tekshiruv

36 ta avtomatik test o‘tdi: SDK koordinata tartibi va barcha yo‘l qismlarini olish, so‘rovlarni birlashtirish, xatodan keyin qayta urinish, eski javobni rad etish, geometriyani saqlash, bekatlar tekshiruvi, e’lon bosqichlari, takroriy yuborish, Telegram mosligi va Node ESM importlari.

Mahalliy yordamchi TypeScript tekshiruvi frontend va server uchun xatosiz. Unda Neon/Dexie deklaratsiyalari vaqtinchalik; bu to‘liq `npm run build` o‘rnini bosmaydi. Jonli Yandex javobi va piksel bo‘yicha brauzer tekshiruvi bu muhitda bajarilmadi: brauzer boshqaruv ulanishi ishlamadi. Vercelga deploy qilinmadi.

## Cheklovlar va deploy

Maps JS internet, amaldagi JavaScript API kaliti, uning kvotasi va domen ruxsatlariga bog‘liq. HTTP Router API kaliti talab qilinmaydi. Manzil matni qidiruvi uchun mavjud Geocoder sozlamasi qoladi. Marshrut yengil avtomobil yo‘li: yuk mashinasi gabariti va maxsus ruxsatlarini hisoblamaydi.

Server mijoz geometriyasining shaklini tekshiradi, provayder imzosini emas. U to‘lov yoki xavfsizlik qaroriga mustaqil dalil bo‘la olmaydi.

Bu tuzatish uchun yangi Neon migratsiyasi kerak emas (mavjud schema va oldingi migratsiyalar qo‘llangan bo‘lishi kerak). Yangilangan kodni `GITHUB_YUKLASH.cmd` orqali yuborib, Vercel buildini tugatish va ochiq ilovani qayta ochish kerak.
