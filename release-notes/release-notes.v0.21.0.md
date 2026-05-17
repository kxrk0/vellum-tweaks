# v0.21.0 — Latency Dashboard, Win11 Timer Fix, 5 Yeni Tweak

Bu sürüm araştırma odaklı: 2026 başında çıkan Win11 24H2 davranış değişikliklerine ve son dönemde duyrulan VBS/HVCI gaming perf etkisine yanıt veriyor. Plus canlı bir Latency Dashboard.

## Latency Dashboard (yeni sayfa)

Kenar çubuğunda yeni "Gecikme" sekmesi. 8 hedef sunucuya canlı RTT/jitter/packet-loss probe (her 2 saniyede): Cloudflare DNS, Google DNS, Steam, Riot Games NA, Riot Games EUW, Battle.net, Epic Games, Discord gateway.

**Probe mekaniği:** TCP-handshake tabanlı (port 443) — ICMP firewall'larına takılmaz. SYN/SYN-ACK round-trip RTT'yi yaklaşık verir, üretim oyun sunucularının çoğunda ICMP'den daha güvenilir.

**Her hedef kartı:**
- Headline RTT (canlı)
- 30 örnek pencereli ortalama
- Jitter (standart sapma)
- Packet loss %
- 60 saniyelik sparkline (LineChart subtle mod)
- Sağlık dot'u: yeşil (<40ms), sarı (40-100ms), kırmızı (>100ms veya kayıp >10%)

Pause/devam butonu — anlık görüntü incelemek için.

## 5 yeni tweak (araştırma destekli)

### Win11 24H2 timer fix (system, safe)
`HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\kernel\GlobalTimerResolutionRequests = 1`

Win10 v2004 ve özellikle Win11 24H2 `timeBeginPeriod()` çağrısını sessizce per-process moduna aldı. Oyunların 0.5-1ms tick beklediği yerde 15.625ms (64Hz) verir → input lag, jitter, choppy frame pacing. Bu değer kernel'a "tüm sürece global uygula" der — ntoskrnl.exe boot'ta okur, restart gerek. Yüksek-impact safe tweak.

### Hypervisor launchtype off (system, moderate)
`bcdedit /set hypervisorlaunchtype off`

VBS/HVCI/Memory Integrity/Credential Guard kapanır. Tom's Hardware ve bağımsız benchmark'lar RTX 40 / Ryzen 7000 sınıfı donanımda 5-15% gaming perf iadesi ölçüyor. Microsoft kendi tavsiye ediyor.

**Açma:** Hyper-V VM, Windows Sandbox, Credential Guard kullanmıyorsan. Enterprise/iş bilgisayarında kapatma.

### TCP CTCP congestion provider (network, safe)
`netsh int tcp set supplemental Internet congestionprovider=ctcp`

Win10+ varsayılanı CUBIC — yüksek bandwidth bulk transfer için tunl. CTCP gecikmeye dayalı erken backoff yapar; oyun paket akışında RTT belirgin daha düz. Sadece Internet template'i etkiler, LAN trafiği değişmez.

### DNS SMHNR off (network, safe)
`HKLM\SOFTWARE\Policies\Microsoft\Windows NT\DNSClient\DisableSmartNameResolution = 1`

Smart Multi-Homed Name Resolution kapanır. DNS sorguları sadece primary adapter'a gider. Multi-NIC sistemlerde (VPN/WiFi+Ethernet) DNS yanıt süresi belirgin hızlanır, oyun launcher'larının connection setup cycle'ı kısalır.

### NIC RX/TX buffers tuning (network, safe)
Aktif NIC için `Set-NetAdapterAdvancedProperty -DisplayName 'Receive Buffers' -DisplayValue 2048` (default 256), TX 1024. Burst paket trafiği sırasında ring-buffer dolması azalır → drop azalır → in-game RTT spike ve rubber-banding düşer. Driver "Receive/Transmit Buffers" advanced property'sini açmıyorsa no-op olur (apply başarılıysa ne kadar NIC etkilendiğini söyler).

## Diğer

- IPC: yeni `IPC.Latency.{ListTargets, ProbeAll}` namespace
- Yeni main process modülü: `src/main/network/latency.ts` (TCP probe)
- LineChart komponenti reuse — sparkline için subtle mod
- Sidebar'da yeni Radar ikonu / "Gecikme" rotası
- Prior shipping: v0.20.0'da gelen Process Suspender, Audio Latency kategorisi, GPU vendor tweak'leri (TDR / PCIe ASPM), per-game graphics overrides hâlâ aktif
