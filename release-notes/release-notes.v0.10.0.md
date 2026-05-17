# Input lag, ping ve latency için 18 yeni tweak

Bu sürüm tek bir hedefe odaklı: oyuncular mermilerin gittiğini hissetsin. 5 input-lag tweak, 8 network latency tweak, 5 boot-level + USB tweak — toplam 18 yeni özellik. Hepsi geri alınabilir, hepsinde uyarı metni var, hepsi kart-grid'e oturur.

## Input lag fix — Oyun sayfası (5)

Pencere odak değişikliği, menü açılması, hung-app kill timeout'u ve DWM kompozitör önceliği — masaüstündeki "yavaş hissetme"yi besleyen klasik kayıtlar.

- **Foreground lock = 0** — `ForegroundLockTimeout=0`. Alt-tab + yeni süreç odakları anında olur, 200 saniyelik default lock penceresi kalkar.
- **Menü gecikmesi = 0** — `MenuShowDelay=0`. Sağ tık / start menü flyout'ları artık 400ms beklemiyor.
- **Kill timeout'ları kısalt** — WaitToKillAppTimeout 1000, HungAppTimeout 1000, AutoEndTasks 1, WaitToKillServiceTimeout 2000. Hung app + service kill akışı eski 5 saniyeden 1-2 saniyeye iner.
- **Background apps kapat** — UWP arka plan broker'ı + Search background toggle kapanır. DPC dalgaları azalır, idle güç düşer.
- **DWM kompozitör önceliği** — MMCSS DWM task profili Priority 6 + High scheduling + High SFIO + GPU Priority 8. Borderless / windowed oyunlarda mouse-to-photon gecikmesi düşer.

## Ping fix — Ağ sayfası (8)

NIC sürücü tarafına 5, TCP yığınına 3 dokunuş. NIC'ler için yeni "Adaptör" alt-tab'ı.

- **Interrupt Moderation kapat (NIC)** — Aktif tüm fiziksel adaptörlerde IM kapatılır. Gelen paket başına anında ISR — ~1-2ms input jitter düşer.
- **Flow Control kapat (NIC)** — 802.3x PAUSE frame'leri kapatılır. Yoğun trafikte downstream stall riski biter.
- **Large Send Offload kapat** — LSOv2 IPv4 + IPv6 NIC seviyesinde kapanır. Oyun paketleri kuyrukta beklemeden anında wire'a gider.
- **RSC (Receive Coalescing) kapat** — IPv4 + IPv6 RSC kapanır. Gelen oyun paketleri batch yerine teker teker işlenir.
- **Energy Efficient Ethernet kapat** — PHY'nin idle anında Low Power moduna geçişi durur. Inter-packet jitter ~16μs azalır.
- **TCP Auto-Tuning kapat** — Internet profilinde Auto-Tuning Disabled. Pencere boyutu sabit kalır, jitter'da TCP-kaynaklı dalgalanma azalır.
- **TCP ECN kapat** — ECN Internet profilinde Disabled'a sabitlenir. Yanlış davranan ev router'larından kaynaklı handshake hatalarının önüne geçer.
- **QoS rezerve = %0** — `NonBestEffortLimit=0`. QoS Packet Scheduler için varsayılan %20 rezervasyon kalkar; tüm bant genişliği best-effort'a açılır.

## Boot-level + USB — Donanım sayfası (5)

Kernel timer kaynaklı DPC latency için bcdedit, USB cihazlarda phantom wake için kernel power flag. Yeni "Önyükleme" alt-tab'ı.

- **Dynamic tick kapat (boot)** — `bcdedit /set disabledynamictick yes`. Kernel timer cadence sabitlenir; frame pacing düzelir, idle güç biraz yükselir.
- **TSC sync = Enhanced** — `bcdedit /set tscsyncpolicy Enhanced`. TSC sayaçları arası drift kernel agresif resync eder, QueryPerformanceCounter hassasiyeti artar.
- **x2APIC etkinleştir** — `bcdedit /set x2apicpolicy Enable`. Modern interrupt controller modu zorlanır; DPC delivery cost düşer.
- **Platform clock kapat** — `bcdedit /set useplatformclock false`. HPET yerine invariant TSC kullanılır; QPC çağrı maliyeti ~100x düşer.
- **USB power saving kapat** — `DisableSelectiveSuspend=1` USB service key'inde. Mouse / klavye wake gecikmesi sıfırlanır, phantom input lag biter.

## Yeni alt-kategori sekmeleri

| Sayfa | Yeni sekme | İçerik |
|---|---|---|
| Ağ | **Adaptör** | NIC sürücü seviyesi (IM, Flow Control, LSO, EEE, RSC) |
| Donanım | **Önyükleme** | bcdedit boot-level (dynamic tick, TSC sync, x2APIC, platform clock) |

Mevcut TCP / DNS / IPv6 / GPU / CPU / RAM / Çevre / Depolama sekmeleri olduğu gibi.

## Bilinen sınırlar

- Boot-level (bcdedit) tweak'leri yeniden başlatma gerektirir. Toggle'ı kapatmak `bcdedit /deletevalue` çağırır — bir sonraki boot'tan itibaren default davranışa döner.
- Bazı NIC tweak'leri Wi-Fi adaptöründe görünmez (driver advanced property listesinde yer almaz). Apply işlemi sessizce skip eder; Get-NetAdapterAdvancedProperty çıktısı boşsa o adaptör desteklemiyor demektir.
- `gaming.disable-bg-apps` UWP Mail / Calendar / Slack gibi arka plan bildirimlerini durdurur — bildirim ihtiyacı varsa açma.
- TCP Auto-Tuning kapatmak yüksek-RTT bağlantılarda (uzak sunucu, VPN) throughput'u düşürür. LAN'a yakın oyun için ideal, dosya transferi senaryosunda revert et.
