# Dashboard rafine — daha sade, daha sessiz

Panel bağıran bir kapak yerine sakin bir günlük açılış sayfasına dönüştü. Drop-cap ısrarı geri çekildi, CPU kartı yeniden çizildi, "Hızlı optimize" butonu doğru yerine yerleşti.

## Hero soft

- Drop-cap "B" 1.45em → 1.12em — okunaklı kalıyor ama artık billboard değil
- Hero başlığı 52px → 42px sm
- "Hızlı optimize" butonu artık alt yazının hemen altında, sistem bilgisi satırıyla aynı hizada — sayfanın bir köşesinde sallanmıyor
- Sistem bilgisi (CPU + Windows) inline mono caps olarak action satırında

## Canlı kullanım kartı yeniden

- Tab'lar (CPU/RAM) artık kartın **içinde**, header satırında — kartla bağlantılı
- Büyük "%48" rakamı 32px → 22px, label inline yanına
- Yeni `subtle` mod LineChart: stroke 2 → 1.5, drop-shadow yok, gradient fill yarısına indirildi
- Chart yüksekliği 200 → 120
- GPU/WIN/VER footer satırı kaldırıldı (zaten hero'da var)

## Soft card stili

Yeni `.vlm-soft-card` utility class'ı: border weight'i azaltılmış, gradient daha hafif, hafif inset highlight. Brief column, chart card, quickstart slabs ve recent log hep aynı yumuşak yüzeyi paylaşıyor.

## Brief column

- Daha sıkı padding (5px → 3px row padding)
- Status dot + mono caps label + value sağda — daha az visual ağırlık
- Açılış satırına purple "idle" tone (önceden farklı tone idi)

## Küçük detaylar

- Section eyebrow font-size 10px → 9.5px (chart label'larıyla tutarlı)
- LineChart `subtle` mod: gradient fill alpha 0.5/0.2 → 0.22/0.08
- Recent log soft card stiline geçti
