# Profil kartlarından dev numerali kaldırıldı

Profile kartlarındaki dekoratif `№ 0X` watermark'ı tamamen kaldırıldı. Kartlar artık doğrudan başlık + içerik — sade, dümdüz, dikkat dağıtmıyor.

## Değişen

- ProfileEntry'den `index` prop'u tamamen çıkarıldı
- Absolute positioned büyük numeral (88px italic gradient watermark) silindi
- Sol padding `pl-32 sm:pl-40` → `px-6` — kartlar normal genişlikte
- Padding hafifletildi: `py-6` → `py-5`

Şimdi kart içeriği:

```
[ Profil adı  HAZIR ]                   [ ▷ Uygula ]
  Açıklama metni satırları
  9 TWEAK ── RİSK YOK
```

Daha az dekorasyon, daha çok bilgi.
