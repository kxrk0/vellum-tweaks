# True Stretch — NVIDIA scaling override Boost & Play akışında

Per-game True Stretch toggle artık `GameDetailModal`'da. NVIDIA sistemde `Boost & Play` başlarken mevcut scaling registry snapshot'lanır, `Scaling=2` (Full-Screen) + `ScalingMode=1` (GPU) yazılır, oyundan çıkınca eski haline döner. AMD/Intel kullanıcısı şimdilik "yakında" notu görüyor. Crash recovery: app kapatılır halde oyun çalışmaya devam ederse, bir sonraki Vellum açılışında orphan snapshot algılanıp restore edilir. CS / Valorant / 4:3 oynayanlar için manuel NVIDIA Control Panel yolculuğu kalkıyor.

## Yeni özellik

- **GameDetailModal'da True Stretch satırı** — sadece `gpuVendor === 'nvidia'` ise gözüküyor. Per-game toggle, `userData/game-prefs.json`'da persist ediliyor.
- **Boost & Play akışı** — `sessionOnly && nvidia && wantsStretch && monitors.length > 0` dört kapısını geçince `Scaling=2 + ScalingMode=1` her NVIDIA-bağlı monitör subkey'ine yazılır.
- **Auto-revert on game exit** — mevcut exit-watcher (process polling) bittiğinde scaling snapshot disk'ten okunup restore edilir.
- **Orphan recovery** — `recoverPendingScalingSnapshot()` app boot'ta `nvidia-scaling-pending.json` varsa restore eder. Crash veya kill-9 senaryosunda kullanıcı stretched halde mahsur kalmıyor.

## Mimari

- `src/main/system/gpu-vendor.ts` — `Get-CimInstance Win32_VideoController` ile vendor detect, NVIDIA precedence, sonuç process lifetime cache'li.
- `src/main/nvidia/scaling.ts` — `readScalingSnapshot/applyFullScreenScaling/restoreScaling` PowerShell helpers. Tampered snapshot key injection guard (`/^[A-Za-z0-9_\-{}]+$/`). Per-op success/fail counter `RESULT $ok $fail` sentinel ile partial-revert observability.
- `src/main/games/prefs.ts` — `game-prefs.json` mem-cached read + write-chain serialized writes. Disk write success'inden sonra cache update (atomicity).
- `src/main/games/boost.ts` — boost-start'ta apply, üç cleanup path'inde (watcher, launch-fail, cancelBoost) revert. cancelBoost guard'lı (broadcastExit revert throw'a karşı korunur).
- `IPC.Games.{ListPrefs, SetTrueStretch}` + preload bridge.
- `SystemInfo.gpuVendor: 'nvidia'|'amd'|'intel'|'other'` shared type.

## 12 commit özet

1. `feat(system)`: GPU vendor detect + getInfo
2. `feat(games)`: prefs.ts disk persistence
3. `fix(games)`: prefs writes serialized + cache after disk success
4. `feat(nvidia)`: scaling snapshot/apply/restore
5. `fix(nvidia)`: snapshot key injection guard + partial-revert tracking
6. `fix(nvidia)`: ops.length on PS spawn failure
7. `feat(ipc)`: games.listPrefs + games.setTrueStretch
8. `feat(games)`: prefsByProfile store + setTrueStretch action
9. `feat(games)`: True Stretch toggle row in GameDetailModal
10. `feat(boost)`: apply at boost-start, revert on exit
11. `fix(boost)`: cancelBoost broadcastExit guard
12. `feat(boost)`: orphan recovery on app boot

## Bilinen sınırlar

- AMD ve Intel scaling override'ı sonraki cycle'larda. AMD ADL SDK / registry yolu farklı, Intel daha az dokümante.
- Game native res'te çalışırken stretch tetiklenmez — driver scaling kullanmıyor (kullanıcı kendi config'inde 1024×768 gibi sub-native bir res seçmiş olmalı).
- Per-game custom resolution forcing kapsam dışı — oyunun kendi config'iyle ayarlanır.
- NVIDIA driver registry path'i (`HKLM\SYSTEM\CurrentControlSet\Services\nvlddmkm\State\DisplaySettings`) R5xx-R6xx driver'larda stable; major driver overhaul'de fallback path eklenebilir.
- UAC denied yazımda apply sessizce skip edilir, oyun normal akışla launch eder (game tweak'leri uygulanmaya devam eder).
