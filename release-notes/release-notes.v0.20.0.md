# v0.20.0 — Process Suspender, Ses Kategorisi, GPU Override'ları

Boost & Play artık çok daha derin: arka plan uygulamaları kernel seviyesinde dondurur, oyuna özel grafik politikaları yazar, ve donanım sayfasına yepyeni ses kategorisi gelir.

## Process Suspender — arka planı dondur, RAM iadesi al

Boost & Play sırasında Discord, Spotify, Chrome, Edge gibi arka plan uygulamalarını NtSuspendProcess ile gerçek anlamda dondurur. Kapatmıyor — donduruyor: süreçler RAM'de duruyor ama 0% CPU tüketiyor, Working Set hızla page out ediliyor, ve oyun çıkınca tek seferde kaldığı yerden devam ediyor (Discord aramayı düşürmez, Chrome sekmelerin "session restore" diyalogu gelmez).

**Donduralacaklar listesi:** Discord/PTB/Canary, Spotify, Slack, Telegram, Skype, Zoom, WhatsApp, Chrome, Edge, Firefox, Opera, Brave, Vivaldi, Outlook, Word, Excel, PowerPoint, Notion, Obsidian, Dropbox, OneDrive.

**Donduramayacaklar (özellikle):** Steam, Riot Client, Battle.net, Ubisoft Connect, EA App, Rockstar, Epic, GOG — oyun launcher'ları kritik, asla dondurulmuyor.

GameDetailModal'da yeni toggle: "Arka planı dondur · Discord · Spotify · tarayıcılar". Tercih per-profile saklanıyor. Crash recovery: Vellum oyun ortasında ölürse bir sonraki açılışta donmuş süreçleri otomatik çözer.

## Ses Latency kategorisi (Donanım → Ses)

Hardware sayfasına yeni "Ses" alt-tab'ı, 3 tweak:

- **Çağrı sırasında oyun sesi kısma** (safe) — UserDuckingPreference=3. Discord/Skype/Teams aktifken Windows'un oyun sesini %80 düşürmesini engeller. Pozisyonel ses bütünlüğü korunur.
- **Tüm enhancement'lar kapalı** (safe) — Bass boost, virtual surround, loudness equalization gibi APO efektleri tüm render endpoint'lerinde kapatılır. AudioSrv restart ediliyor; çıkış kuyruğunda 5-15ms latency iadesi.
- **DRM korumalı pipeline kapalı** (moderate) — Protected Audio DG yolu kapatılır, render kuyruğunda 1-3ms latency. Netflix HD Audio düşük kalitede çalabilir — sadece rekabetçi oyun için.

## Per-game grafik override'ları

Boost-time'da oyuna özel `HKCU\SOFTWARE\Microsoft\DirectX\UserGpuPreferences` girişi yazılıyor. 3 yeni toggle GameDetailModal'da:

- **Auto-HDR zorla** — `AutoHDREnable=1`. SDR oyunları HDR olarak render eder.
- **VRR zorla** — `VRROptimizationEnable=1`. G-Sync/FreeSync'i pencere modunda da etkin tutar.
- **dGPU zorla** — `GpuPreference=2`. Hibrit sistemlerde discrete GPU'ya yönlendirir, iGPU'ya düşmeyi engeller.

Oyun çıkınca eski değer geri yükleniyor (snapshot bazlı). URI-only oyunlar için detection enrichment pass'i eklendi — Steam/Riot URI ile başlayan oyunların exe yolu profile detect rule'larından çözülüyor, böylece override'lar bu oyunlarda da çalışıyor.

## GPU sistem tweak'leri (vendor-aware)

Hardware → GPU altına 2 yeni:

- **TDR timeout 10s** (moderate) — Windows GPU watchdog süresi 2s'den 10s'ye. Path-tracing / ML compute yüklerinde sahte sürücü resetleri önlenir. NVIDIA + AMD discrete only.
- **PCIe ASPM kapalı** (safe) — Aktif güç planında PCIe ASPM disable edilir (powercfg üzerinden). dGPU'ya her erişimde 1-50µs uyandırma gecikmesini siler. NVIDIA + AMD discrete only.

Vendor-locked driver setting'lerinin çoğu (NVIDIA Reflex, Low Latency Mode, Threaded Optimization, AMD Anti-Lag) registry değil binary blob'larda — bu turda direct erişilemediği için pas geçildi.

## Diğer

- IPC: `SetGpuOverride` → `SetBoostPref` (genelleştirildi, backgroundSuspend ile aynı kanaldan)
- detect.ts: URI-source oyunlar için executablePath enrichment (Steam/Riot URI ile başlayan oyunlar artık exe yolunu da getiriyor)
- prefs.ts: yeni generic `setBooleanPref` helper, `setTrueStretch` da onu kullanıyor
- v0.19.0'da gelen multi-monitor True Stretch fix + 5 yeni launcher chain (Battle.net/Ubisoft/EA/Rockstar/GOG) + restore point + panic revert UX hâlâ aktif
