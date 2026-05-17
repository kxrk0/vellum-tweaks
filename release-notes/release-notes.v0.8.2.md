# Game cards yeniden — gerçek görseller + tipografik lettermark fallback

Oyun kartları artık abstract glyph yerine 16:9 başlık görseli kullanıyor: Steam-detected oyunlar Steam'in public CDN'inden header görseliyle, diğerleri tipografik lettermark (oyun adı + glyph watermark) ile. Standart third-party launcher davranışı (GOG Galaxy, Heroic vb. ile aynı).

## Yeni card layout

```
┌──────────────────────────────┐
│ [16:9 cover]                 │
│                       STEAM  │
├──────────────────────────────┤
│ Counter-Strike 2              │
│ FPS · 11 TWEAK                │
├──────────────────────────────┤
│ ▷  BOOST & PLAY            →  │
└──────────────────────────────┘
```

3 ayrı bölge: cover header, body (başlık + meta), footer (outline buton). Hairline'lar ile bölünmüş.

## Görsel kaynağı

Steam'de bulunan 6 oyun için runtime'da Steam'in public CDN'inden header çekiliyor (`cdn.cloudflare.steamstatic.com/steam/apps/{appid}/header.jpg`):

- Counter-Strike 2 · Apex Legends · PUBG: BATTLEGROUNDS · Rainbow Six Siege · GTA V · Rocket League

Steam'de olmayan 6 oyun (Valorant, Fortnite, Warzone, Overwatch 2, League of Legends, Roblox) için tipografik lettermark: oyun adı Sora display font ile, accent renkli gradient zemin üzerinde, GameIcon glyph low-opacity watermark olarak arkaya yerleştirilmiş.

## Image fallback

`<img onError>` handler — header URL fail ederse otomatik lettermark'a düşer. Offline veya CDN sorununda da görsel görünür kalır.

## CSP genişletme

`img-src` direktifine `cdn.cloudflare.steamstatic.com` ve `shared.akamai.steamstatic.com` eklendi.

## Hover detayları

- Cover image hover'da `scale-[1.04]` ile yumuşak yakınlaşma (700ms)
- Source chip'i (STEAM/EPIC/RIOT/MANUEL) cover üstünde glass blur'lu pill olarak duruyor
- Cover alt yarısında transparent → bg-base gradient veil okunabilirlik için
