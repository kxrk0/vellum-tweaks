# Gaming Hub polish — özel SVG ikon seti, ghost butonlar

Oyun kartları ve butonları rafine edildi. Emoji ikonlar yerine her oyun için özel çizilmiş SVG glyph'ler, dolu gradient buton dolguları yerine outline-stroke ghost butonlar.

## 12 parçalık özel SVG ikon seti

Her oyun için tek bir tasarım dilinde çizilmiş benzersiz SVG glyph'i:

- **Valorant** — eş merkezli reticle + V notch
- **Counter-Strike 2** — 4 uçlu pusula yıldızı
- **Apex Legends** — üçgen apex + iç zirve
- **Fortnite** — fırtına spirali (göz + sarmal kol)
- **Warzone** — paraşüt kanopi + asker silüeti
- **PUBG** — tava (tabela loot)
- **Overwatch 2** — altıgen + diyagonal visor
- **Rainbow Six Siege** — gökkuşağı yayı + 6 rakamı
- **League of Legends** — çapraz kılıçlar
- **Rocket League** — futbol topu + hareket izi
- **GTA V** — kalın V + yıldız
- **Roblox** — eğik küp blok

Hepsi 24×24 viewBox, 1.7px stroke, rounded caps, currentColor — oyun başına accent rengi alıyor. Logo klonlamaca değil; trademark güvenli, Velvet sistemiyle uyumlu.

## Ghost outline butonlar

Yeni `.vlm-outline-pill` utility class:

- 1px gradient ring (mauve → bronze)
- transparent iç (önceki dolu gradient yerine)
- `aurora-text` ile gradient renk yazı
- `:hover` parlatma + soft glow

Uygulandığı yerler: GameCard footer "BOOST & PLAY", GameDetailModal CTA, GamingPage "Manuel ekle", AddGameDialog "Ekle" + "Gözat".

## Card layout fix

GameCard yeniden bölündü:

```
┌─────────────────────────────────┐
│ [SVG icon]              STEAM   │
│                                 │
│ Counter-Strike 2                │
│ FPS · 11 TWEAK                  │
│ ─────────────────────────────── │
│ ▷  BOOST & PLAY            →    │
└─────────────────────────────────┘
```

Hairline ile body ve footer ayrı bölgelerde — buton tam genişlik, artık 2 satıra kayboluyor değil. Apex/PUBG/Valorant gibi dar kartlarda da sorunsuz.

## Detay modal'ı

- Üstteki büyük emoji yerine 32px SVG icon — accent rengiyle
- Footer butonlar tutarlı outline-pill stiline geçti
- "Listeden kaldır" yumuşak outline (border only) butonu
