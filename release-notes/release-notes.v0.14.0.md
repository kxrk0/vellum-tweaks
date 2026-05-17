# Update modal akışı sağlamlaştı, BulkActionDialog progress + 5 yeni tweak

Üç koordineli iş: (1) Update modal'ın "İndir → Yeniden başlat" akışındaki bug düzeldi — autoUpdater polling 'available'ı tekrar fire ettiğinde modal artık prompt'a düşmüyor. (2) "Önerilenleri uygula" gibi tüm bulk işlemler için yeni `BulkActionDialog` — progress bar, mevcut tweak adı, başarılı/hata sayaçları, iptal, sonunda hatalı kayıtları yeniden deneme. (3) 5 yeni tweak: Game DVR comprehensive off, GPU pref high, Snap Assist off, scheduled tasks cleanup, Reserved Storage off (DISM).

## Update modal — 'available' re-emit bug fix + install transition

Bug: kullanıcı "İndir" → indirme bitiyor → "Yeniden başlat" gözüküyor → tıklanınca modal tekrar "İndir"e dönüyor → 2. tıklamada işliyor.

Sebep: electron-updater her 10 saniyede bir `update-available` event'ini re-emit ediyor (download bitse bile, install pending olduğu için "available" sayıyor). Eski handler her event için `setAvailable` çağırıp phase'i geriye sarıyordu.

Fix:

- Modal handler'ı artık `phase === 'downloading' | 'downloaded' | 'installing'` ve aynı versiyon ise duplicate `available` event'lerini ignore ediyor.
- Yeni `'installing'` phase'i — kullanıcı "Yeniden başlat"a basınca anında set edilir, button "Yeniden başlatılıyor…" spinner'a dönüşür, modal Esc/click-outside ile kapanmıyor.
- UpdateListener (toast) de aynı korumayı uyguluyor — modal'la çakışan toast bildirimi atılmaz.
- Settings sayfasındaki PendingUpdateCard 'installing' phase'i için disabled spinner gösteriyor.

Net etki: download sonrası tek tıkla restart işliyor; "ikinci kez tıklamak" diye bir adım kalmadı.

## BulkActionDialog — progress + live status + cancel + retry

Yeni component `BulkActionDialog` — eski `ConfirmDialog`-için-bulk akışını üç-fazlı bir state machine ile değiştiriyor:

| Faz | Görüntü |
|---|---|
| **Confirm** | Title · Description · Risk distribution grid · Restore-point checkbox (advanced > 0 ise default ON) · Vazgeç / Onayla |
| **Running** | Spinner · Mevcut tweak adı · `i / N · %P` progress bar · "✓ X başarılı · ✗ Y hata" sayaçları · İptal et |
| **Done** | "✓ X başarılı · ✗ Y hata" özet · Hatalı kayıtların listesi (her biri kendi hata mesajıyla) · Kapat / **Hatalıları yeniden dene** |

İptal cooperative — loop her item arasında `cancelRef.current`'i kontrol eder. Mid-flight item bitirilir, kalanlar "İptal edildi" olarak işaretlenir.

**Wired into:**
- `CategoryPage` (Network · System · Privacy · Hardware) → "Önerilenleri uygula" + "Hepsini geri al"
- `Gaming` page → aynı iki bulk action
- `Dashboard` → "Hızlı optimize" CTA

Tek-tek toggle akışı (kart üzerindeki Switch) eskisi gibi anlık kalıyor — sadece bulk akışı yeni dialog kullanıyor.

## 5 yeni tweak

### Oyun

- **`gaming.game-dvr-comprehensive-off`** — `GameDVR_Enabled`, `GameDVR_FSEBehaviorMode`, `AppCaptureEnabled`, `AudioCaptureEnabled`, `HistoricalCaptureEnabled` (HKCU) + `AllowGameDVR` group policy (HKLM) + `AutoGameModeEnabled` + `ShowStartupPanel` (GameBar HKCU). Mevcut `gaming.disable-gamebar`'dan çok daha kapsamlı; Win+G hotkey'ini ve Xbox capture broker'ını tamamen susturuyor.
- **`gaming.gpu-perf-preference-high`** — `HKCU\Software\Microsoft\DirectX\UserGpuPreferences\DirectXUserGlobalSettings = "GpuPreference=2;"`. Hybrid laptop'larda oyunlar varsayılan olarak dGPU'da açılır. Per-app override hâlâ kazanır.
- **`gaming.disable-snap-assist`** — `SnapAssist=0`, `EnableSnapBar=0`, `EnableSnapAssistFlyout=0`, `JointResize=0`. Win11 maximize-button hover popup'ı + snap suggestion overlay'leri kapanır. DWM yükü düşer.
- **`gaming.scheduled-tasks-cleanup`** — 12 telemetry/CEIP scheduled task `schtasks /Change /Disable` ile kapatılır (Compatibility Appraiser, ProgramDataUpdater, KernelCeipTask, UsbCeip, WinSAT, DiskDiagnostic, Feedback DmClient, vs.). Idle DPC dalgaları görünür şekilde azalır. Var olmayan görevler sessizce skip edilir.

### Sistem

- **`system.disable-reserved-storage`** — `DISM /Online /Set-ReservedStorageState /State:Disabled`. Win11'in ~7-10 GB Reserved Storage rezervasyonu kalkar; idle compact-and-stage maintenance durur. Bir feature update staged ise DISM reddeder, hata mesajı kullanıcıya geçirilir.

Hepsi `recommended: true`, çoğu safe risk. Game DVR comprehensive ve GPU preference high'da Win+G ve hybrid GPU pil ömrü için warning chip'leri var.

## Bilinen sınırlar

- Update modal "Yeniden başlat" sonrası `quitAndInstall(false, true)` çağrılır. Eğer user UAC'yi reddederse veya antivirus installer'ı bloklarsa, app kapanmaz ve modal "Yeniden başlatılıyor…" durumunda kilitlenir. İlerideki bir turda 5 saniyelik timeout + "Yeniden dene" fallback eklenecek.
- BulkActionDialog her tweak'i sequential işliyor. Çoklu paralel olarak çalıştırmak teorik olarak hızlandırırdı ama tweak'ler genellikle tek disk yazımına bağlı; sequential daha güvenli.
- `gaming.scheduled-tasks-cleanup` tweak'i 12 görev için tek bir on/off durumunda — birini açık tutmak isteyen kullanıcı için granular toggle yok. V.B'de per-task toggle eklenebilir.

---

## Sırada (sonraki tur)

- True stretch / non-aspect-preserving fullscreen feature — Boost & Play akışına entegre, NVIDIA Display Mode override (NvAPI veya nvidia-smi -aspectFastTrack/scaling).
- Website redesign — vellumtweaks.com için interaktif 3D preview, dark purple tema, eşsiz tipografi/grid sistemi, footer/navbar overhaul. `frontend-design` skill'i ile.
