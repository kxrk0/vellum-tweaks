# Charcoal palette · login persistence · oyun kartı bug

Tema baştan aşağı vellumtweaks.com ile aynı charcoal monokrom paletine geçti. Login sürekli atma ve oyun kartına basınca ekranın gitmesi sorunları kapatıldı.

## Düzeltmeler

- **Login sürekli atma**: Vellum hem admin hem normal kullanıcı modunda çalıştığı için Windows DPAPI kasası sürekli context değiştiriyor, eski kod token dosyasını silip kullanıcıyı atıyordu. Artık admin ve user için ayrı şifrelenmiş kasa, decrypt fail dosyayı silmiyor, primer fail edince diğer kasa fallback olarak deneniyor.
- **Oyun kartına basınca ekran gitme**: GameDetailModal'ın conditional mount'u ile Radix Dialog'un open prop'u tight-coupled idi; kapanma animasyonu başlayınca state hemen `null` oluyor, modal unmount, ekran flash. Detail data ve open-flag ayrıldı, 280 ms timer ile veri drop ertelendi.

## Tasarım

- **Charcoal monokrom palette**: Önceki Velvet Plum (mauve+gold) yerine Vercel-tarz charcoal #141414 base, surface stack #1a/#1f/#26, borders #1f/#2c/#404040, pure-white text. Tüm `aurora-*` ve `vlm-*` utility'leri içerideki gradient referansları nötralize edildi — hiçbir component dosyasına dokunmaya gerek kalmadı.
- **Geist + Geist Mono**: Sora/Manrope/JetBrains font ailesi siteyle senkron Geist + Geist Mono'ya değiştirildi.
- **Status renkleri**: success #50e3c2, warning #f5a623, danger #ee0000 — websiteyle aynı ton.
