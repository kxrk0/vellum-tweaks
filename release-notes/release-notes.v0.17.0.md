# True Stretch için tek tıkla otomatik kurulum

NVIDIA Control Panel'de manuel adımları okumak ve tıklamak yerine artık tek tıkla başlatılabilir bir kurulum sihirbazı var. Vellum NVCP'yi sana açar, registry'i poll eder, sen Apply'a bastığın an otomatik fark eder ve True Stretch'i devreye sokar.

## Akıllı kurulum

True Stretch toggle'ını ilk açtığında Vellum önce NVIDIA registry probe'unu çekiyor. Eğer per-monitor scaling subkey'ler hazırsa toggle direkt kaydediliyor. Eğer driver henüz config oluşturmadıysa (en yaygın senaryo) tek seferlik kurulum dialog'u açılıyor.

Dialog'da **NVCP'yi Aç** butonuna basıyorsun:
- Vellum `nvcplui.exe`'yi senin için başlatıyor
- Registry'i 2 saniye aralıklarla, 90 saniyeye kadar dinliyor
- Sen NVCP'de "Adjust desktop size and position → Scaling → Full-screen + Override → Apply" yapıyorsun
- Apply'a basar basmaz Vellum subkey'lerin oluştuğunu fark ediyor, dialog otomatik "Hazır" durumuna geçiyor ve True Stretch kaydediliyor

NVCP'nin nereye kurulduğunu Vellum kendi buluyor (Program Files veya Program Files (x86) altındaki standart nvcplui.exe path'i).

## Küçük düzeltmeler

- True Stretch toggle'ı kapatma (OFF) artık probe çekmiyor — sadece açma akışında kurulum kontrolü yapılıyor
- Setup dialog 90 saniyede subkey üretimi göremezse net bir timeout mesajı veriyor ("NVCP'de Apply'a bastığından emin ol")
- Setup esnasında dialog'u kapatırsan poll loop'u temiz biçimde iptal ediliyor
