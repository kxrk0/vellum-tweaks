# v0.21.4 — Sistematik kontrast & renk audit'i

Beyaz-on-beyaz "görünmez metin" hataları logo dışında 11 farklı yerde daha vardı. Hepsini hallettik. Aynı paste'te kalan amber tinted geriye kalan akıntıları da temizledik. Splash ekranı tamamen yenilendi.

## Düzeltilen kontrast hataları (white-on-white invisible)

- **HesapGroup avatar inicialleri** — `text-white` on white-gradient circle → `#0a0a0a` koyu charcoal. İlk harf görünür artık.
- **SidebarAccountChip avatar inicialleri** — aynı bug, aynı fix.
- **UpdateAvailableModal modal header ikonları** — Sparkles / RefreshCw / Loader2 / AlertTriangle hepsi `text-white` idi, white tile içinde → `#0a0a0a`. Error fazı dahil hepsi tek dilde.
- **Settings → Pending Update card ikon** — Icon `text-white` → `#0a0a0a` (error fazı kırmızı tile, beyaz kalıyor).
- **WhatsNew header Sparkles** — text-white → `#0a0a0a`.
- **LoginFlowModal step icon** — confirming/verifying/default fazlarında ShieldAlert/ShieldCheck/Sparkles white-on-white → `#0a0a0a`. Success (yeşil) ve error (kırmızı) için beyaz korundu.
- **LoginFlowModal step indicator (active)** — Loader2 white-on-white → `#0a0a0a`.
- **BulkActionDialog running phase Loader2** — white-on-white → `#0a0a0a`.
- **Button primary variant** — `.aurora-glow` zaten `color: var(--bg-base)` (koyu) yapıyordu ama `text-white` Tailwind class'ı override ediyordu. Class kaldırıldı — artık primary butonların üstündeki yazı gerçekten okunuyor.

## Amber/Orange residue kaldırıldı

- **OnboardingScreen "Hesabınla bağlan" CTA box-shadow** — `rgba(245,166,35,0.22)` (amber) → nötr `rgba(0,0,0,0.45)` drop shadow.
- **OnboardingScreen ambient orbs** — top-left amber drift + bottom-right cyan → ikisi de neutral white wash. Welcome canvas tek bir tonal sistemde konuşuyor artık.
- **TitleBar VellumMark** — eski chevron path `M2 3l4 6 4-6` + outdated double-tile yapısı → yeni V `M4 5 L10 5 L16 19 L22 5 L28 5 L16 27 Z` matte slab. Sidebar/Onboarding/Splash ile aynı dil.
- **WhatsNew "Şu Anki" rozeti** — v0.21.3'te zaten düzeltilmişti (kayıt için).
- **Profiles "HAZIR" rozeti** — amber `#f5a623` border + bg + text → inverted white-gradient pill koyu charcoal text ile. "KAYITLI" rozeti success-green korundu (semantik).
- **WeightBar (almanac)** — amber bar `#f5a623 → #ffd28a` → nötr `#ffffff → #d4d4d4`. White glow.

## Splash screen redesign

- **Logo** — eski `M4 6l8 12 8-12` thin chevron + `rgba(245,166,35,*)` amber rings → yeni V solid-fill 32-viewBox path + matte charcoal slab. Onboarding/Sidebar/TitleBar ile bitebit aynı.
- **Aurora orbs** — amber + cyan → ikisi de neutral white. Tek tonalite.
- **Progress bar** — amber `#f5a623 → white` → tüm-beyaz `rgba(255,255,255,0.4) → #ffffff` + soft white glow.
- **`--accent` CSS variable** kaldırıldı (artık hiç kullanılmıyor).
- **2 yeni tip ekran fact'ı** — "Win11 24H2 timer fix" ve "PCIe ASPM" şu anki çalışma listesinden.

## Etki

UpdateAvailableModal, WhatsNew, Settings'tek pending update kartı, LoginFlow, BulkActionDialog, AccountChip, HesapGroup ve SplashScreen — uygulamanın user-facing yüzey alanının büyük bir parçası — hepsi tutarlı bir okunabilir "white tile = dark icon" diline geçti. Tek sapma kalan semantic warning (amber `--warning` token, sadece gerçek tehlike sinyalleri için) ve semantic success (green `--success`, "olumlu durum" göstergeleri için).
