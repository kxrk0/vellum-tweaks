# Per-game lettermark — Steam dışı 6 oyun için karakteristik tipografi

Steam dışı oyunlar için kart görseli tipografi-odaklı bir kimlikle yenilendi. Her oyun kendi karakterine göre özgün bir gradient + ornament setiyle render ediliyor. Wikipedia URL hotlinkinden vazgeçildi (üçüncü-parti CDN'den hotlinking ticari ürün için sağlam değil).

## Per-game lettermark designs

| Oyun | Treatment |
|---|---|
| **Valorant** | Diagonal scan-line + reticle ring corner ornament, kırmızı atmosferik gradient, "VALORANT" 40px display extrabold |
| **League of Legends** | Altın filigran köşe ornamenleri, koyu lacivert + altın radial gradient, "LEAGUE OF" eyebrow + büyük "Legends" |
| **Fortnite** | Storm spiral SVG köşe ornamenti, mor + sarı vibrant gradient, "FORTNITE" 42px |
| **Warzone** | Stencil-style diagonal stripe pattern, askeri turuncu + koyu, "Call of Duty" eyebrow + büyük "WARZONE" |
| **Overwatch 2** | Hex dot pattern bg, "OVERWATCH" 34px + dev altın gradient "2" yanında |
| **Roblox** | Mini-grid blok pattern bg, kırmızı atmosferik gradient, "ROBLOX" 44px |

Hepsi:
- Sora display extrabold typography
- Per-game accent rengi gradient'lerde aktif
- Original SVG ornaments (reticle, filigree, storm spiral, dot grids)
- Game name = nominative fair use label (kim için tweak profili olduğunu gösterir)

## Steam-detected 6 oyun

Counter-Strike 2, Apex Legends, PUBG, Rainbow Six Siege, GTA V, Rocket League değişmedi — Steam'in public CDN'inden direkt header görseli (third-party launcher standardı).

## Kaldırılanlar

- `headerStyle: 'logo'` Wikipedia URL referansları (Valorant + LoL)
- LogoOnGradient component dead code olarak kalıyor (typecheck temiz, ileride başka kaynak için kullanılabilir)
