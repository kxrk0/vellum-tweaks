# Tweak Hub Reform — kart-grid layout, alt-tab navigasyon, yeni Donanım sayfası

Tweak sayfaları temelden yeniden çizildi. Risk-grouped ListingRow yerine grid card layout, üstte alt-kategori sekmeleri, sayfa başında universal search/filter/sort. Yeni Donanım sayfası GPU/CPU/RAM/Çevre/Depolama alt-tab'larıyla geliyor — 12 yeni hardware tweak ile.

## Yeni kart sistemi

Her tweak artık bir grid card:
- Sol üst: kategori-scoped lucide ikon (mauve tile içinde)
- Title: Sora display 14px font-semibold
- Description: Manrope 12px, 3 satıra clamp
- Bottom: risk dot + mono caps risk label · Warning chip · Switch
- Hover: hairline accent + lift, applied'ta shadow-glow

3 sütunlu responsive grid (1280px üstü 3-col, dar pencerede 2 ya da 1-col).

## Alt-kategori sekmeleri (TweakSubtabs)

Her sayfanın üstünde kendi alt-kategorileri:

| Sayfa | Sekmeler |
|---|---|
| Ağ | Tümü · TCP · DNS · IPv6 |
| Sistem | Tümü · Görsel · Bellek · Depolama · İndeksleme · Performans |
| Donanım (yeni) | Tümü · GPU · CPU · RAM · Çevre · Depolama |

Aktif sekme: gradient underline (vlm-rule-grow). Sekme başına kayıt sayısı sağda muted gözükür.

## Yeni Donanım sayfası

Optimizasyon grubunda yeni "Donanım" sidebar item. 12 yeni tweak:

**GPU** (4): max-perf state, MSI interrupt mode (advanced), TDR timeout extend, DirectX pre-render queue
**CPU** (3): min state %100 (AC), C-state idle off, paging executive disable
**RAM** (2): standby clear (one-shot), page combining off
**Çevre** (2): mouse HID queue, klavye repeat fast
**Depolama** (1): scheduled defrag off

Her birinde hand-authored warning text, gerçek registry/powercfg/schtasks implementasyonu.

## Schema

`TweakDescriptor`'a 3 yeni opsiyonel alan:
- `subcategory?: string` — alt-tab id'si
- `warning?: string` — kart üzerindeki uyarı tooltip'i
- `recommended?: boolean` — ileride gelecek analyzer için flag

`TweakCategory`'ye `'hardware'` eklendi.

`registryToggle` helper'ı bu yeni alanları geçirecek şekilde güncellendi; mevcut tweak'lere subcategory + warning'ler tek bir merkezi META map'i üzerinden eklendi (registry.ts).

## Universal search/filter/sort

Mevcut TweakToolbar primitives'i her sayfada görev yapıyor — search input, risk filter pill, sort pill, sonuç sayacı. Hepsi alt-tab + arama + filter + sort kombinasyonuyla çalışır.

## IPC

`Tweaks.List` payload'ı genişledi: artık `tier`, `subcategory`, `warning`, `recommended` alanları da gönderiliyor.

## Sıradaki turlar

- **S.2 (içerik)**: 30-40 yeni tweak (Privacy debloat genişletme, Servisler için "Önerilen kapatmalar" tab'ı, Apps debloat). Privacy ve Gaming-recommended-section'ı aynı kart sistemine geçer.
- **S.3 (analyzer)**: Per-tweak `analyze()` → RECOMMENDED / OPTIMAL / SKIP. Dashboard'da "İyileştirme önerileri" panel + per-section A/B/C grading.
- **S.4 (detector / trigger / alerter)**: Sistem olay watcher'ları + kural motoru + in-app notification stack.

## Bilinen sınırlar

- Privacy ve Gaming sayfalarının kendi custom yapıları var; bu turda CategoryPage refactor onlara dokunmadı (S.2'de geçecekler).
- Cleanup, Services, Startup ve Profiles farklı veri şekilleri olduğu için (segmented control, weight bar, scope grupları) kart-grid'e dönüştürülmedi — kendi yapılarında kalıyor.
