# Valorant + LoL kartları için gerçek wordmark

Steam'de olmayan iki büyük rekabetçi oyun — Valorant ve League of Legends — artık tipografik lettermark yerine Wikimedia Commons üzerinden servis edilen resmi wordmark görseliyle render ediliyor. Diğer Steam-dışı oyunlar (Fortnite, Warzone, Overwatch 2, Roblox) typografik lettermark'ta kalmaya devam ediyor — onlar da güzel duruyor.

## Yeni `headerStyle` varyantı

`GameProfile.headerStyle: 'cover' | 'logo'` alanı eklendi:

- `'cover'` — Steam header.jpg gibi tam-bleed banner görseli (default)
- `'logo'` — transparent wordmark image, gradient bed üzerinde ortalanmış, GameIcon glyph low-opacity watermark olarak

Yeni `LogoOnGradient` component lettermark ile aynı zemini paylaşıyor — kart visual rhythm tutarlı kalıyor.

## CSP

`img-src` direktifine `upload.wikimedia.org` eklendi.

## Hover

Logo görseli hover'da hafif `scale-[1.04]` ile büyüyor — Steam cover'larıyla aynı micro-interaction.
