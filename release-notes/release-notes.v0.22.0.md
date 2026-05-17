# v0.22.0 — Discord Rich Presence + Boost Geçmişi

İki yeni özellik; ikisi de aynı boost lifecycle event stream'ine bağlı.

## Discord Rich Presence

Boost & Play çalışırken Discord status'ünde Vellum görünür:

```
Oynuyor: Vellum Tweaks
Boosting · Valorant
13 tweak applied
```

Ne zaman ne gösterir:
- **Application name** (Oynuyor satırı): "Vellum Tweaks" — oyunun adı DEĞİL. Discord developer portalında kayıtlı app name'den gelir.
- **Details** (alt satır): "Boosting · <oyun adı>". Hangi oyunun boost edildiğini söyler.
- **State** (en alt satır): "{N} tweak applied". Apply chain ilerledikçe sayı canlı olarak güncellenir.
- **Elapsed timer**: boost başladığı andan itibaren tickliyor.

Açma/kapama: **Settings → Entegrasyonlar → Discord Rich Presence** (default açık).

Mekanikler:
- Local IPC transport (Windows named-pipe) — OAuth yok, network çağrısı yok.
- Discord açık değilse, app id register edilmemişse, ya da bağlantı düşerse — **fail-soft**. Boost akışını hiç bloklamaz, sessizce log'a düşer.
- Tweak apply chain'i sırasında activity her başarılı tweak'ten sonra güncellenir (sayı canlı).
- Settings'ten kapatınca activity hemen temizlenir, IPC pipe kapanır.

## Boost Geçmişi (`/history`)

Sidebar → "Geçmiş". Her Boost & Play oturumunun timeline'ı:

- **Oyun adı + zaman** (Bugün 14:32 / 8 May 09:14 vb.)
- **Tweak sayısı** (uygulanan), **süre** (boost'un başından sonuna), **revert sayısı**
- **Exit chip** — normal / launcher zaman aşımı / 20 dk üst sınır / başlatılamadı / iptal / hata. Her durum kendi tone'unda (success-yeşili, warning-amber, danger-red).
- **Flag chip'leri** — bu oturumda hangi opsiyonel feature'lar açıktı: Seans / True Stretch / Suspend / GPU Override.

Mekanikler:
- `<userData>/boost-history.json` üzerinde yaşar. Son 50 oturum saklanır, eskiler düşer.
- Oturum başlangıcında satır açılır, tweak'ler uygulandıkça incremental update olur (crash mid-chain → "8/13 tweak'i uygulamış" doğru kayıtlı kalır).
- Oturum bitince exit reason + revert count stamp'lenir.
- App boot'ta `reconcileOnBoot()` çağrılır: önceki çalışmadan kalan in-flight satırlar varsa "error" olarak finalize edilir + açıklayıcı mesaj eklenir.
- Stats: timeline başında toplam oturum, toplam tweak, toplam süre.

Latest oturum dot'u rail'de pulse animasyonuyla, in-flight oturum dot'u da pulse ile.

## Boost lifecycle hooks

İki yeni feature aynı altyapıdan besleniyor:

```
boostAndPlay()
├── recordHistoryStart() ──→ history.json (in-flight row açılır)
├── discord.setBoostActivity() ──→ Discord pipe (etkinlik yazılır)
├── apply tweak loop:
│   ├── recordHistoryApplied() ──→ incremental update
│   └── discord.setBoostActivity() ──→ count update
├── (game runs)
└── exit (clean / launcher-timeout / hard-ceiling / cancel / error / no-revert)
    ├── recordHistoryEnd() ──→ exit reason + revert count
    └── discord.clearActivity() ──→ Discord status temizlenir
```

`endTelemetry` helper'ı her revert site'ında deterministic — historyId'yi clearActive'den önce yakalıyor, böylece async revert akışında bile doğru satır finalize ediliyor.

## Diğer

- Yeni IPC namespace: `IPC.Discord.SetEnabled`, `IPC.History.{List,Clear}`
- Yeni paketler: `discord-rpc` + `@types/discord-rpc`
- `Discord App ID`: env üzerinden (`VELLUM_DISCORD_APP_ID`) veya kod-içi placeholder. Production deploy'unda gerçek app id ile replace edilmeli.
- Settings store'a `discordRichPresence` pref'i eklendi (persistent localStorage), useEffect ile main'e sync.
