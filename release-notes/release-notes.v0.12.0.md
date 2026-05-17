# Smart Analyzer foundation — Dashboard'da İyileştirme önerileri, her sayfada skor

Vellum artık 60+ tweak'ini analiz ediyor. Her tweak'e bir verdict atanıyor — `recommended` (uygula), `optimal` (yapacak bir şey yok), `skip` (sistemine uygun değil). Dashboard'da yeni "İyileştirme önerileri" panel top-5 öneriyi tek tıkla aksiyon alarak gösteriyor; her tweak sayfasının üst köşesinde A+/A/B/C/D/F harf-skoru chip'i; her kartta "Önerilir" verdict rozeti. Bu V.A foundation; V.B'de gerçek per-tweak smart analyzer'lar geliyor.

## Yeni: İyileştirme önerileri panel (Dashboard)

Dashboard'a yeni bir bölüm geldi — `№ 3 İyileştirme önerileri`. Stat row'un hemen altında, Bugün/Canlı kullanım spread'inin üzerinde. İçinde:

- **Genel skor chip'i** — bütün makinen için A+/A/B/C/D/F harf-skoru. Hover'da `aktif / toplam · bekleyen öneri`.
- **Top 5 önerilen tweak** — index numerali + tweak adı + risk dot + warning chip + tek-tıkla apply switch. Her satırda kategori breadcrumb (örn. "network") deep-link.
- **Yükleme durumu** — analyzer hesaplıyorken muted "İyileştirmeler hesaplanıyor…", boş durumda "sistem optimal görünüyor" marginalia.

## Letter-grade chip — her tweak sayfasında

Network · Gaming · System · Privacy · Hardware sayfalarının üst sağına TweakGradeChip eklendi. PageHeader'ın bulk butonlarının solunda gözüküyor.

Hesaplama: `optimal verdict / available tweak`. Eşikler: ≥0.95 A+ · ≥0.85 A · ≥0.75 B · ≥0.60 C · ≥0.40 D · altı F. Renk: A/A+ mauve gradient, B/C gold, D/F nötr.

Hover'da `aktif / toplam · bekleyen öneri`. Yanına `+N` rozeti gelir bekleyen öneri varsa (mauve).

## TweakCard verdict chip'i

Her kartın footer'ında risk dot'unun yanına yeni bir chip eklendi. Sadece `verdict === 'recommended'` ve tweak henüz uygulanmamışsa gözüküyor:

> ⚡ Önerilir

Mauve gradient · sparkle ikon · hover tooltip "Vellum bu sistem için bunu öneriyor" (veya analyzer'ın döndürdüğü reason metni).

## Mimari

- **`AnalyzerVerdict`** type — `'recommended' | 'optimal' | 'skip'`. `TweakRuntimeStatus`'a bağlı, IPC `Tweaks.List` payload'ı her kayıt için `verdict` + opsiyonel `verdictReason` taşıyor.
- **Default heuristic** (main/analyzer/index.ts) — `not available → skip`, `applied → optimal`, `recommended === true → recommended`, else `optimal`.
- **`TweakImplementation.analyze?(ctx)`** — opsiyonel hook. V.A'da boş bırakıldı; V.B'de per-tweak custom analyzer'lar (DNS ping, NIC sürücü inspection, GPU vendor detect, vs.) bu hook'a takılacak.
- **Renderer optimistic update** — `useTweaks.setApplied(id, applied)` artık verdict'i de yeniden hesaplıyor. UI hemen tepki veriyor; arka plan yeniden-load gerekmiyor.

## Sıradaki tur (V.B)

Per-tweak smart analyzer'lar:

- `network.dns-cloudflare`: mevcut DNS'e ping et, >50ms ise recommend.
- `network.nic-interrupt-moderation`: `Get-NetAdapter` → adaptör sürücü adına göre IM özelliğini destekleyen kontrol; destekliyor + IM açıksa recommend.
- `gaming.timer-resolution`: registry mevcut değer, default ise recommend.
- `hardware.gpu-prefer-max-perf`: `Get-CimInstance Win32_VideoController` → NVIDIA değilse skip; NVIDIA + uygulanmamışsa recommend.
- `hardware.cpu-min-state-100`: `powercfg /q SCHEME_CURRENT` mevcut min ≠ 100 ise recommend.

15-20 tane high-value tweak için custom analyzer; default heuristic kalan tüm tweak'ler için.

## Bilinen sınırlar

- **Privacy sayfası** hâlâ kendi custom layout'unda (BloatChecklist tab + risk-grouped). Grade chip görünmüyor; Privacy migration sonraki turda.
- **Live refresh** yok — analyzer sadece app açılışında ve her toggle'dan sonra (lokal heuristic) çalışıyor. Manuel yeniden hesaplama için Dashboard'a refresh butonu V.B'de.
- **Skip durumu Dashboard'da gizleniyor** — improvements panel sadece `recommended`'ları gösteriyor. Skip'ler hep gizli, bu by design.
