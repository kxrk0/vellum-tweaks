# v0.22.1 — Switch ON state yeşile çekildi

Önceki sürümde Switch ON state'i beyaz track + dark thumb idi. Daha berrak görünüyordu ama "active = aktif" semantik sinyalini taşımıyordu. Şimdi Switch açıkken success-yeşili (`var(--success)` #50e3c2) track + white thumb — uygulamanın geri kalanındaki "aktif/uygulandı" semantiğiyle (KAYITLI rozeti, latency dashboard sağlık dot'u, success toast) tutarlı.

## Detay

- **Track**: `bg-success` (#50e3c2) ON state'inde
- **Thumb**: white sabit (her iki state'de) — track'in renk değişimi state cue'sunu tek başına taşıyor
- **Outer glow**: `0 0 10px -2px rgba(80,227,194,0.5)` — küçük boyutta da fark edilir aktif vurgusu
- **Inner ring**: `inset 0 0 0 1px rgba(0,0,0,0.18)` koyu yeşil iç ring → flat blob değil, tactile pill
- **Focus outline** beyazdan yeşile çekildi — ton tutarlılığı

Etki: tüm tweak kartları (Hardware/Network/Gaming/System/Privacy), GameDetailModal'daki sessionOnly + True Stretch + Process Suspender + GPU Override toggle'ları, Settings'teki autoUpdate + Discord Rich Presence toggle'ları — hepsinde aynı "yeşil = aktif" sinyali.
