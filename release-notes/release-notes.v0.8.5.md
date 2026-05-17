# Custom kapak görseli — kendi görselini ekle

Steam'de olmayan oyunlar için (Valorant, Fortnite, Warzone, Overwatch 2, LoL, Roblox) kart kapağına kendi görselini ekleyebilirsin artık. Hatta Steam'de olan oyunlar için de Steam header'ını override edip istediğin görsele geçebilirsin. Görsel bilgisayarında kalır — Vellum sadece lokal olarak `userData/covers/` klasörüne kopyalar, başka yere göndermez.

## Akış

1. Bir oyun kartına tıkla → detay modal'ı aç
2. "Kart kapağı" bölümünde **Ekle** butonuna bas
3. PNG / JPG / JPEG / WEBP / GIF dosyası seç
4. Kart anında yeni görselle render olur — uygulamayı kapatıp açtığında da kalır

İstediğin zaman **Değiştir** veya çöp ikonuyla kaldırabilirsin.

## Render önceliği

Aynı kart için birden fazla görsel kaynak varsa öncelik sırası:

1. **Custom cover** (sen eklediysen) — full bleed, tam kart ölçüsü
2. **Steam CDN header** — Steam-detected oyunlar için Steam'in resmi banner'ı
3. **Typographic lettermark** — fallback (Valorant scan-line, LoL altın filigran, vs.)

## Teknik

Yeni IPC: `Games.OpenImageDialog`, `Games.SetCover`, `Games.RemoveCover`, `Games.ListCovers`.

CSP `img-src` direktifine `file:` eklendi — sadece kullanıcı tarafından açıkça seçilmiş yollar render ediliyor; ana process kopyalama esnasında uzantı whitelist + dosya varlığı doğrulaması yapıyor.

Görsel kopyaları `%APPDATA%/vellum-tweaks/covers/{profileId}.{ext}` altında durur. App'i kaldırdığında bu klasör de silinir.
