# v0.21.2 — Logo redesign

Marka V'si yenilendi: kenar turuncuları gitti, V daha belirgin oldu, gövde mat.

## Yeni V

- **Tek path solid fill V** — eski iki-stroke chevron yerine tek bir solid path. İç notch (16, 19) ve dış uç (16, 27) üzerinden çizilen geometrik V; dolgu üst→alt `#ffffff → #c4c4c4` matte gradient.
- **Charcoal slab** — `#1c1c1c → #0d0d0d` 155° gradient. Üstte 1px iç highlight (yukarıdan tek ışık kaynağı hissi), 1px iç border, soft drop shadow. Hiç kromatik aksan yok.
- **Halo kaldırıldı** — onboarding ekranındaki amber radial gradient → nötr beyaz ambient (rgba(255,255,255,0.10) → 0). V'yi tek odak noktası yapar.

## Etkilediği yerler

- `OnboardingScreen.tsx` — Hoş geldin ekranındaki büyük lockup
- `Sidebar.tsx` — uygulamanın sol kenar çubuğundaki küçük marka

Aynı path her iki yerde — gerektiğinde başka yerlere de aynı `M4 5 L10 5 L16 19 L22 5 L28 5 L16 27 Z` path'i ile genişletilebilir. Web tarafı da aynı geometriye geçti (vellumtweaks.com).
