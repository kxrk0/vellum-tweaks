# FPS Gaming Hub — oyun kütüphanesi, Boost & Play, 4 yeni tweak

LagoFast'ın lokal optimizasyon felsefesini Vellum'a taşıyoruz. Yeni Oyun sayfası bir hub'a dönüştü: yüklü oyunlarını otomatik algılıyor, her biri için hazır tweak profili tutuyor, tek tıkla "Boost & Play" pipeline'ı çalıştırıyor. VPN/proxy ağı yok — yerelde yapabileceğimiz her şey.

## Oyun kütüphanesi

- Steam, Epic Games ve Riot Client kurulumlarını otomatik tarar
- Manuel ekleme: kendi .exe'ni seç, profile bağla
- 12 popüler FPS/competitive oyun için curated profil:
  - Valorant, CS2, Apex Legends, Fortnite, Warzone, PUBG, Overwatch 2, Rainbow Six Siege, League of Legends, Rocket League, GTA V, Roblox
- Her oyun için "ideal in-game settings" notu (sadece bilgi — uygulamak sana kalmış)

## Boost & Play

Her oyun kartında "Boost & Play" butonu. Tıkladığında:
1. Profile özel tweak'ler sırayla uygulanır (toast ile canlı progress)
2. Oyun launcher URI'si veya .exe ile başlatılır (Steam URI tercih edilir)
3. **Sadece bu seansta** modu: oyun çıkışında uygulanan tweak'ler otomatik geri alınır
4. Crash veya görünmeme durumunda bile fallback revert

## 4 yeni FPS-odaklı tweak

| Tweak | Ne yapar |
|---|---|
| `gaming.cpu-priority-separation` | Foreground app boost (Win32PrioritySeparation = 26) — scheduler oyun penceresine daha agresif zaman dilimi verir |
| `gaming.timer-resolution` | GlobalTimerResolutionRequests = 1 — Windows 11'in oyunların yüksek çözünürlüklü timer taleplerini onurlandırması |
| `gaming.disable-power-throttling` | PowerThrottlingOff = 1 — Hybrid CPU'larda thread'lerin verimlilik çekirdeğine sıkıştırılmasını engeller |
| `gaming.tcp-ack-frequency` | Tüm aktif NIC'lerde TcpAckFrequency=1 + TCPNoDelay=1 — twitch paketlerinden ~40ms latency düşürür |

Her tweak geri alınabilir, registry yedeklemesi otomatik.

## Detay paneli

Bir game card'a tıkla → modal açılır:
- Sol kolon: bu profile'ın uygulayacağı tweak listesi
- Sağ kolon: "İdeal oyun-içi ayarlar" (Grafikler, Performans, Mouse, Launch options)
- Alt: "Sadece bu seansta" toggle + "Boost & Play" CTA + (manual eklenmişse) "Listeden kaldır"

## Teknik notlar

Yeni IPC: `Games.ListProfiles`, `Games.Detect`, `Games.AddManual`, `Games.RemoveManual`, `Games.BoostAndPlay`, `Games.CancelBoost`, `Games.OpenExeDialog`, `Games.OnBoostProgress`, `Games.OnGameExit`.

Yeni dosyalar:
- `src/main/tweaks/gaming/{cpu-priority,timer-resolution,power-throttling,tcp-ack}.ts`
- `src/main/games/{profiles,detect,boost}.ts`
- `src/main/ipc/games.ts`
- `src/renderer/src/stores/games.ts`
- `src/renderer/src/components/games/{GameCard,GameDetailModal,AddGameDialog,BoostListener}.tsx`

## Sonraki tur (M.2 — sketch)

- In-game FPS overlay (transparent + always-on-top BrowserWindow)
- Background app suspension (Discord/Spotify/browser)
- Process priority on game.exe (Realtime/High)
