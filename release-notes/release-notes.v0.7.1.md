# İtalic accent'i kaldırdık + Profile numeral düzeltildi

Almanac geçişinde başlıklarda kullandığımız italic gradient accent'i kaldırdık — artık tüm büyük display başlıklar dik duruyor. Profil kartlarındaki dev `№ 01` numeralinin başlık üstüne taşması da giderildi: numeral artık dekoratif bir arka plan katmanı.

## Düzeltmeler

- Tüm büyük display başlıklarda italic accent kaldırıldı: "Geri kazanılan alan." artık dik. Hero/Onboarding, Web Hero/FeatureGrid/DownloadSection, tüm desktop PageHeader'ları kapsıyor.
- Dashboard hero drop-cap'i italic yerine upright (font sistemiyle tutarlı).
- Profil kartlarında dev numeral artık absolute decorative katman (opacity 0.18) — body içeriğine bindirmiyor, kart içinde estetik bir watermark gibi duruyor.
- Drop-cap span'inden `aria-hidden` kaldırıldı — screen reader artık başlığı doğru okuyor (önceden ilk harf gizleniyordu).

## Korunan italic kullanımları

Marginalia, devre dışı kayıt notları ve servis açıklamaları gibi küçük editorial side-note'lar italic kalmaya devam ediyor — bunlar büyük başlık akışını bozmuyor, kasıtlı baskı dilinin parçası.
