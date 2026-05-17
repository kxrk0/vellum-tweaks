# v0.21.5 — Switch görünmezlik bug'ı + tweak kart "ikiz GÜVENLİ" düzeltmesi

İki gerçek tasarım hatası ve birkaç tutarlılık iyileştirmesi.

## Switch görünmezlik bug'ı (toggle ON state)

Switch'in ON state'inde track beyaz (`--accent: #ffffff`) ve thumb da beyaz idi → thumb track'in içine karışıp kayboluyor, kullanıcının gözüne "düz beyaz şişkin pill" olarak gözüküyordu.

- **Thumb ON state** — `bg-white` → `bg-bg-base` (koyu charcoal). Beyaz track üzerinde keskin koyu thumb, app'in geri kalanındaki "white tile → dark icon" dilini kuruyor.
- **Track ON state** — `inset 0 0 0 1px rgba(0,0,0,0.08)` ince iç ring eklendi, beyaz slab karanlık çevreye karşı düz görünmüyor.
- **Thumb shadow** — ON state'inde shadow biraz daha derin (`rgba(0,0,0,0.55)` vs `0.4`), thumb track üzerinde "yapışık" değil "kalkık" duruyor.

Etki: Network/Gaming/Hardware/System/Privacy hepsindeki tweak kartlarındaki Switch'ler. Onboarding flow'daki sessionOnly toggle. GameDetailModal'daki True Stretch + Override toggle'ları. WhatsNew + UpdateAvailableModal opsiyonel toggle'ları.

## TweakCard — ikiz "GÜVENLİ" rozeti

Risk pill ("GÜVENLİ" / "ORTA" / "İLERİ") YANINDA bir de Warning/Safe chip vardı. Tweak'in açık bir warning text'i yoksa Safe chip "Güvenli" yazıyordu — ki bu zaten risk pill ile aynı bilgiyi tekrar ediyordu.

- **Safe chip kaldırıldı** — Warning chip artık yalnızca tweak'in hand-authored `warning` text'i varsa görünür. Yoksa risk pill tek başına yeterli.
- **Warning chip rengi danger-red → warning-amber** — uyarılar hata değil ihtar. Aynı semantic ayrım modal'da da uygulandı (uyarı callout'u red'den amber'e).

## TweakDetailModal — "Önerilir" rozeti kontrast iyileştirmesi

- "Önerilir" pill rengi `var(--accent-soft) = #e5e5e5` translucent white bg → inverted white-gradient + koyu charcoal text. Diğer "şu anki" / "yeni sürüm" / "HAZIR" pill'leriyle aynı dilde tek tutarlı görünüm.

Tüm kart + modal yüzeyi artık tek tutarlı görsel sözlükte konuşuyor: koyu surface → beyaz vurgu, beyaz tile → koyu içerik, semantic colors (success-green, warning-amber, danger-red) yalnızca ait oldukları yerlerde.
