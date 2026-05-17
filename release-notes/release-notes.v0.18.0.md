# True Stretch artık Windows API üzerinden — NVCP gerekmiyor

NVIDIA Control Panel'i açıp 4 click yapma zorunluluğu tamamen kalktı. Vellum artık Windows'un kanonik `SetDisplayConfig` Win32 API'sini doğrudan çağırıyor; NVIDIA/AMD/Intel — hangi GPU vendor'da olursan ol, True Stretch tek bir toggle ile çalışır.

## Yeni yöntem: SetDisplayConfig

Daha önce True Stretch için NVIDIA'nın `nvlddmkm\State\DisplaySettings\<EDID-hash>` registry kayıtlarını override ediyorduk. Sorun: NVIDIA bu subkey'leri ancak NVCP'de scaling ayarı yapıldıktan sonra üretiyor ve EDID-türevli hash undocumented — bizim sentezleyemediğimiz tek nokta.

Yeni yol Windows'un display stack'ine doğrudan yazıyor: `QueryDisplayConfig` ile aktif tüm display path'lerin scaling değerlerini okuyor, hepsinde `DISPLAYCONFIG_SCALING_STRETCHED` (=3) flag'ini set edip `SetDisplayConfig` ile uyguluyor. Driver bunu kendi native scaling moduna çeviriyor — NVIDIA'da full-screen GPU scaling, AMD/Intel'de eşdeğer mod. Snapshot/restore otomatik: oyun çıkışında her path'in orijinal scaling değeri geri yazılıyor.

NVCP açma sihirbazı artık tetiklenmiyor — toggle'a tıklarsın, kaydolur, Boost &amp; Play'e basarsın, çalışır.

## Migration notu

True Stretch artık tüm GPU vendor'larında görünür (NVIDIA-only kısıtlaması kalktı). Eski NVIDIA registry yolu kod-bazında fallback olarak duruyor — SetDisplayConfig 0 active path raporlarsa (rare edge case) ve kullanıcı NVIDIA'daysa devreye giriyor.

Snapshot dosyaları artık iki format destekliyor: `dispconfig-pending.json` (yeni) ve `nvidia-scaling-pending.json` (eski). App boot'ta her ikisi de kontrol edilir, hangi format varsa restore edilir, dosya temizlenir.

## Küçük düzeltmeler

- True Stretch toggle'ında probe/setup-gate kaldırıldı; doğrudan kaydediliyor
- Modal tooltip "NVIDIA scaling" yerine artık "SetDisplayConfig API üzerinden Boost & Play sırasında devreye sokar" yazıyor
- Fail durumunda kullanıcıya net mesaj: "Ekran sürücüsü stretched scaling'i reddetti — sürücüleri güncellemeyi dene"
