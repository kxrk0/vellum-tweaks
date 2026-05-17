# Oyun sayfası grid'e taşındı, 6 yeni stratejik tweak

Oyun sayfasının "Önerilen tweak'ler" bölümü tek bir grid'e oturdu — yeni alt-tab şeridiyle (Tepki / Çekirdek / Performans / Mouse / Güç) v0.10.0'da gelen 5 input-lag tweak'i artık doğru sekmesinde gözüküyor. 4 yeni gaming + 1 hardware + 1 network tweak eklendi: MPO disable, Fast Startup off, Transparency off, Animations off, CPU mitigations off, NetBIOS off.

## Oyun sayfası — yeni layout

Eski "GÜVENLİ / ORTA / İLERİ" risk-grouped liste yerine artık aynı kart-grid sistemine oturuyor:

- **TweakSubtabs** — Tümü · Tepki · Çekirdek · Performans · Mouse · Güç. Her sekme aktif olduğunda gradient underline çizilir.
- **TweakToolbar** — search input, risk filter pill, sort pill (mevcut Network/Hardware sayfalarındaki ile aynı).
- **TweakCard grid** — 1/2/3 kolon responsive. Her kart içinde kategori-scoped lucide ikon, Sora başlık, 3-satır description clamp, risk dot + Warning chip + Switch.
- "Hepsini uygula" / "Hepsini geri al" butonları bölüm başlığında kalmaya devam ediyor.

OYUN KÜTÜPHANESİ bölümü ve Boost & Play akışı dokunulmadı — game library tamamen aynı kalıyor.

## Yeni gaming tweak'leri (4)

- **MPO (Multi-Plane Overlay) kapat** — `OverlayTestMode = 5`. MPO bug'ları ile gelen flicker / crash / frame drops kapanır; DWM klasik kompozisyona düşer. (AMD'nin yıllardır önerdiği fix.)
- **Fast Startup kapat** — `HiberbootEnabled = 0`. Her boot temiz başlar, driver state boot'lar arası birikmez. Karşılığında shutdown→boot ~5s uzar.
- **Transparency efektleri kapat** — `EnableTransparency = 0`. Start menu / taskbar / Settings'in canlı blur'u kapanır, DWM kompozisyon yükü düşer.
- **Pencere animasyonları kapat** — MinAnimate=0 + TaskbarAnimations=0. Minimize/maximize zoom + taskbar fade kapatılır; pencere etkileşimleri 250-350ms gecikmeden kurtulur.

Hepsi safe risk · geri alınabilir · per-tweak warning text'i var.

## Yeni advanced tweak'leri (2)

- **CPU mitigations kapat (Spectre/Meltdown)** — *Donanım › CPU.* `FeatureSettingsOverride = 3` + Mask 3. Spectre v2 + Meltdown + MDS yan-kanal koruması kapanır. Eski Intel CPU'larda %15-20'ye kadar CPU geri kazanılabilir. Risk: ileri. **GÜVENLİK uyarısı:** kötü amaçlı JS / sürücü / USB belleği okuyabilir hale gelir; sadece tek-kullanıcılı, güvenli ortamlarda kullan.
- **NetBIOS over TCP kapat** — *Ağ › Adaptör.* Tüm aktif NIC arayüzlerinde `NetbiosOptions = 2`. Legacy isim çözümleme broadcast loop'u susar; modern DNS / SMB akışı sorunsuz devam eder.

## Bilinen sınırlar

- MPO disable HDR oyunlarda HDR yolu MPO'ya bağımlıysa HDR'ı kırabilir — sorun yaşarsan revert et.
- Animations / transparency kapatınca Win11 görsel olarak "düz" hisseder; bilinçli bir trade-off.
- CPU mitigations kapatma seçeneği `recommended: false` ile geliyor — UI'da default açık değil, kullanıcı bilinçli olarak switch'lemeli.
- NetBIOS kapatma sadece NetBT arayüz key'leri olan NIC'lerde çalışır (Wi-Fi'da olur, USB tethering'de olmayabilir).
