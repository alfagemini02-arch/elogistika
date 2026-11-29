# Admin panel va sayt qulayligi tahlili

2026-11-29. Manba: AdminPortal.tsx, App.tsx, Dashboard.tsx, domain.ts, handler.ts va uslub fayllari. Bu kod tahlili; production brauzerida foydalanuvchi sinovi bajarilmagan.

## Ushbu yangilanishda bajarildi

- Admin bosh sahifasi qayta tuzildi: asosiy sarlavha, yangilanish vaqti, bo‘limga olib boruvchi to‘rtta ko‘rsatkich, tezkor vazifalar, faollik ulushlari, yangi hisoblar va harakatlar jurnali.
- Statistikalar mavjud admin-overview javobidan olinadi. O‘sish foizlari, daromad va tarixiy grafiklar o‘ylab topilmadi. Faollik chiziqlari — faol yozuvlar / jami yozuvlar; ular vaqt bo‘yicha o‘sish emas.
- Bosh sahifa va jadvallarga yuklanish skeletlari, bo‘sh holat va qayta urinish imkoniyati qo‘shildi.
- Bo‘lim almashtirishda jadval komponenti yangidan ochiladi; avvalgi bo‘lim filtrlari va natijalari aralashmaydi.
- Filtrlarni tozalash tugmasi, qidiruv/holat maydonlari uchun nomlar, 0 natijada to‘g‘ri sahifalash yozuvi qo‘shildi.
- Asosiy holat, rol va audit kodlari o‘zbekcha nom bilan chiqariladi; noma’lum audit kodi asl qiymatda qoladi.
- Admin dizaynida tipografika, vizual ustuvorlik, rangli ko‘rsatkichlar, jadvallar va mobil joylashuv yaxshilandi.
- Sayt bo‘ylab kartochka kirishi, oynalar ochilishi, tugma javobi, bo‘lim o‘tishi, yuklanish va faollik chiziqlari animatsiyalari qo‘shildi. Yangi paket talab qilinmaydi.
- Reduced motion sozlamasi barcha animatsiyalarni o‘chiradi. Xarita koordinatalari va marker transformlariga tegilmagan.

## Keyingi funksional ishlar — ustuvorlik bo‘yicha

| Ustuvorlik | Aniqlangan kamchilik | Tavsiya etiladigan yechim | Natija |
|---|---|---|---|
| Yuqori | Shikoyatlarda mas’ul xodim, javob va ko‘rib chiqish muddati yo‘q | Mas’ul, ustuvorlik, ichki izoh, yakuniy qaror va muddat maydonlari | Murojaat yo‘qolib qolmaydi, navbat aniq bo‘ladi |
| Yuqori | Bloklash/tasdiqlash ayrim hollarda bir bosishda bajariladi; boshqa amallarda browser confirm ishlatiladi | Bir xil tasdiqlash oynasi: shaxs/e’lon nomi, oqibat va sabab; sababni auditga yozish | Tasodifiy amallar kamayadi |
| Yuqori | Faqat bosh admin/oddiy admin ajratilgan | Moderator, yordam xizmati va kuzatuvchi vakolatlarini serverda alohida tekshirish | Xodimga faqat kerakli amallar beriladi |
| Yuqori | Admin uchun MFA va o‘z-o‘ziga kirishni tiklash oqimi yo‘q | Ikki bosqichli kirish, tiklash kodlari, sessiyalar ro‘yxati | Hisobga kirish boshqaruvi yaxshilanadi |
| Yuqori | Admin sessiyasi tekshiruvining har qanday xatosi tokenni o‘chiradi | 401/403 ni tarmoq va 5xx xatolaridan ajratish, vaqtinchalik xatoda qayta urinish | Internet uzilishi foydalanuvchini hisobdan chiqarmaydi |
| O‘rta | Statistikada sana oralig‘i va taqqoslash yo‘q | Kun/hafta/oy filtri, Toshkent vaqtida server agregatsiyasi, oldingi davr bilan taqqoslash | Haqiqiy o‘sish va pasayish ko‘rinadi |
| O‘rta | Jadval uchun umumiy natija soni yo‘q; 50 ta yozuv bo‘lsa keyingi sahifa taxmin qilinadi | Serverda 51-yozuv yoki cursor pagination, alohida count | Bo‘sh keyingi sahifalar kamayadi |
| O‘rta | Audit tafsilotlari xom JSON ko‘rinishida | Harakatlar lug‘ati, oldingi/yangi qiymatlar, sana va administrator filtri | Hodisani tez tushunish mumkin |
| O‘rta | E’lon va foydalanuvchi tafsilotlari jadvalga siqilgan | Yon tafsilot oynasi: aloqa, marshrut, reyslar, shikoyatlar va tarix | Bo‘limlar orasida ortiqcha yurish kamayadi |
| O‘rta | Jadval eksporti va saqlangan filtrlar yo‘q | Tanlangan davr/ustunlar bo‘yicha CSV/XLSX; shaxsiy ma’lumot va formula injection nazorati | Hisobot olish tezlashadi |
| O‘rta | Integratsiya holati faqat qo‘lda tekshiriladi | So‘nggi muvaffaqiyatli bot/baza/routing tekshiruvi va xato vaqti; sirlarni chiqarmaslik | Nosozlik ertaroq aniqlanadi |
| O‘rta | Asosiy saytda ko‘p bekatli e’lon shakli uzun | Qoralama, bosqichlar bo‘yicha saqlash, yakuniy tekshiruv ekrani | E’lon yaratishni tugatish osonlashadi |
| Past | Ro‘yxat mobil ekranda gorizontal aylantiriladi | Ustun tanlash va mobil kartochka rejimi | Telefonda tezkor moderatsiya qulaylashadi |

## Dizayn va animatsiya mezonlari

Animatsiya ma’lumotni kechiktirmasligi, tugmani harakatlantirib bosishni qiyinlashtirmasligi kerak. Kirish effektlari 250–700 ms oralig‘ida, takrorlanadigan effektlar faqat yuklanish uchun ishlatiladi. Vazifaga aloqasiz doimiy parallax va aylanadigan statistikalar qo‘shilmadi. Ko‘rsatkichlar aniq raqam sifatida darhol o‘qiladi.

## Tekshiruv va qolgan cheklov

Paket o‘rnatish registry.npmjs.org uchun ENOTFOUND bilan to‘xtadi. Ushbu yangi UI uchun to‘liq TypeScript/Vite build va brauzer sinovi hali tasdiqlanmagan. Avvalgi 14 ta test natijasi yangi UI o‘zgarishlarini tasdiqlamaydi.

Deploydan oldin npm run build va npm test bajarilsin. Brauzerda 360/768/1440 px, klaviatura bilan boshqarish, reduced motion, bo‘sh baza, API xatosi va sekin tarmoq holatlari tekshirilsin. Production, baza sxemasi va ruxsatlar bu yangilanishda o‘zgartirilmadi.
