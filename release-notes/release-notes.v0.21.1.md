# v0.21.1 — Update modal kontrast düzeltmesi

Hızlı bir görsel hata düzeltmesi: yeni sürüm güncelleme modalında ve Settings → Pending Update kartında "yeni sürüm" pill'i beyaz arka plan üzerine beyaz yazı çiziyordu — pill görünüyor ama versiyon numarası okunamıyordu.

## Düzeltme

- **UpdateAvailableModal version pill** — `#0a0a0a` text on white-gradient background. Inverted Vercel-style yüksek kontrast.
- **Settings → Pending Update card** — aynı düzeltme.

## Görsel iyileştirmeler

- **Mevcut → Yeni mini-card** yeniden düzenlendi: tek satır pill çift yerine "Mevcut" / "Yeni" overline label'ları + boyut hiyerarşisi (yeni pill belirgin daha büyük). Hangisinin neye karşılık geldiği bir bakışta okunur.
- **Yeni sürüm pill** 2.4 saniyelik soft breath animasyonu — outer glow nefes alır, kullanıcının gözünü hedefe çeker. Ok da aynı cadence ile sağa doğru 2px kayar (yön hissi).
- Card'a üst hairline highlight eklendi — modal'ın kendi üst kenarıyla aynı ışık dilini konuşur.

CSS keyframes: `update-version-breath`, `update-arrow-shift` (`globals.css`).
