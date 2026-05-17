# Tüm purple kalıntıları + amber/cyan accent + modal animasyon kilidi

Tema baştan aşağı çalışsın, hiç purple/gold kalmasın diye 268 inline gradient ve bg değeri taranıp neutralize edildi. Yerine amber ve cyan ile spesifik vurgu noktaları eklendi.

## Düzeltmeler

- **Oyun kartına basınca ekranın gitmesi**: Dialog keyframe'lerinde `animation-fill-mode` yoktu. Açılış animasyonu kesilirse modal opacity 0'da kilitleniyordu — Tailwind transform ile keyframe transform'u arasındaki yarış da sahnenin tamamen görünmez kalmasına yol açıyordu. Modal ve overlay keyframe'lerine `both` fill-mode eklendi, GameDetailModal'a daha kontrastlı charcoal gradient surface verildi.
- **Onboarding'de kalmış purple drift**: Welcome ekranındaki iki büyük orbital glow ve brand mark'taki mauve→bronze gradient temizlendi. Yerine subtle amber + cyan halo geldi, brand mark charcoal yüzeye amber inner ring ile çiziliyor.

## Tasarım

- **218 inline replacement + 50 background tint**: 31 component dosyasında purple `#b47ad9`, gold `#c9a063`, gold-text `#d6b27a`, ve eski Velvet Plum bg tint'leri (`rgba(31,21,38)`, `rgba(20,14,26)`, `rgba(37,26,45)` vb.) charcoal-uyumlu equivalents'e taşındı.
- **TweakCard ikon container'ı silindi**: Ağ/Oyun/Sistem tweak kartlarındaki kutulu ikonlar gitti. İkon artık sadece beyaz dış-çizgili (1.6 stroke, plain `text-text-primary`).
- **Spesifik accent renkleri**:
  - **Amber `#f5a623`**: Onboarding halo, splash atmosphere, brand mark inner ring, `HAZIR` profil badge, Cleanup `WeightBar`, splash progress bar.
  - **Cyan `#50e3c2`**: Dashboard `LineChart` (CPU/RAM grafiği), `KAYITLI` profil badge, splash counterpoint orb.
  - Geri kalan her şey beyaz/charcoal/border-default ölçeğinde.
- **Splash screen**: Eski purple→gold orb'lar amber+cyan'a çevrildi, brand mark charcoal+amber ring'e döndü.
