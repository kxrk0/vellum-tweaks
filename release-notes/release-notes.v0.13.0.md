# Önerilenleri uygula filter, kart detay modal, kart üstü yıldız + auth persistence fix

Dört iş tek bir release'te: "Hepsini uygula" artık sadece analyzer'ın önerdiklerini uyguluyor (advanced/uyarılı kayıtlar tek tek onay bekliyor); her tweak kartına tıklanınca ne yaptığını ve neyi amaçladığını anlatan açıklama modal'ı açılıyor; "Önerilir" yazısı dar viewport'larda Switch'i sıkıştırıyordu — artık sağ üst köşede küçük bir yıldız ikonu olarak gözüküyor; ve en önemlisi — programı kapatıp açtığında bazen sayfa değişince kullanıcıyı oturum dışına atan auth bug'ı düzeldi.

## "Önerilenleri uygula" — sadece recommended

Hepsini uygula → "Önerilenleri uygula". Buton artık sadece şu kriterleri sağlayan tweak'leri sıraya sokuyor:

- `verdict === 'recommended'` (analyzer onay verdi)
- `available === true` (sürücü/donanım uygun)
- `applied === false` (henüz aktif değil)

Sayı buton üzerinde rozet olarak gözüküyor — "Önerilenleri uygula 7" gibi. Confirm dialog risk dağılımı da bu filtrelenmiş set üzerinden hesaplanıyor.

"Hepsini geri al" da paralel davranıyor: artık sadece şu anda **applied** olanları geri alıyor; zaten kapalı tweak'leri yeniden no-op ile dolaşmıyor. Buton üzerinde aktif tweak sayısı rozeti.

Advanced + warning chip taşıyan kayıtlar (`hardware.cpu-mitigations-off` gibi) artık topluca dokunulmuyor — kullanıcı tek tek kart üstünden onay verip uygulamak zorunda. Güvenlik açısından önemli.

## TweakDetailModal — kart tıklandığında detay açılıyor

Her tweak kartı artık tıklanabilir. Klikleyince yeni `TweakDetailModal` açılıyor:

- **Risk pill** + uygulanmış mı + önerilir mi rozetleri
- **Tam açıklama** — kart üzerindeki 3-satır clamp yok, full description
- **Risk açıklayıcı kutusu** — GÜVENLİ/ORTA/İLERİ ne demek, plain Türkçe
- **Uyarı callout** — `state.warning` varsa kırmızı kutu içinde AlertTriangle ile
- **Hızlı facts grid** — Kategori · Restart gerekli mi · Geri alınabilir · Subkategori
- **Referans linki** — Microsoft Learn / vendor KB external linki
- **Aksiyon butonu** — Apply / Geri al / Premium kilitli (badge'a göre uygun olan)

Switch'e tıklamak modal'ı açmıyor — tweak'i toggle ediyor. Premium badge'a tıklamak tooltip'i gösteriyor, modal'a değil. Lock butonuna tıklamak Premium toast'unu açıyor. Hepsi `stopPropagation` ile kart tıklamasından bağımsız.

Klavye erişilebilirliği: kart `role="button"` + `tabIndex=0` + Enter/Space modal'ı açıyor.

## Sağ üst köşede yıldız — "Önerilir" pill'i kaldırıldı

Kart footer'ında risk dot + warning chip + switch düzeni dar viewport'ta sıkıştığı için "Önerilir" yazısı switch'i ekranın sağına itip kaybolmasına yol açıyordu.

Yeni düzen: `verdict === 'recommended' && !applied` durumda kartın sağ üst köşesine küçük yuvarlak yıldız (lucide `Star`) eklendi. Mauve/gold gradient çerçeve, dolgulu yıldız. Tooltip "Vellum bunu öneriyor" (veya analyzer'ın döndürdüğü reason).

Footer artık temiz: sadece risk dot + warning/güvenli chip + switch. Hangi viewport'ta olursa olsun switch hep görünür.

## Auth persistence fix — network hatasında oturum atılmıyor

Bug: kullanıcı uygulamayı kapatıp açtığında bazen sayfa değiştirir değişmez "giriş yap" ekranına atılıyordu. Sebep: `bootstrapAccount` boot anında `/api/license/refresh` çağrısı yapıyor, network erken hazır olmadığında çağrı throw ediyor, eski kod **her hata için** `clearSession()` ile dosyayı siliyordu.

Düzeltme — `tryRefreshSession`:

| Senaryo | Davranış |
|---|---|
| Server `200 OK` ile yeni token döner | Yeni token disk'e yazılır, broadcast |
| Server `401/403/invalid_grant/revoked` döner | Session silinir, broadcast `null` (gerçek logout) |
| Network/DNS/TLS/5xx hatası | **Cached session korunur**, retry zamanlanır |
| Disk'te session yok | `null` döner, no-op |

Bootstrap iki faza bölündü:

1. **Phase 1** — disk'teki cached account'u anında broadcast et. Renderer AuthGate'i gecikme yaşamadan geçiyor.
2. **Phase 2** — background `refreshLoop` exponential backoff ile yeniden dener (5s, 15s, 45s, 2min, 5min). Sadece auth-rejection oturumu siliyor; transient hata cached'ı koruyor.

Ek tetikleyici: **window focus** olayında `retryAccountRefreshOnFocus` çağrılıyor. Kullanıcı alt-tab'dan döndüğünde (genelde network ayağa kalkmış oluyor) refresh tekrar denenir. 1 dakikalık throttle var — başarılı bir refresh'ten sonra bir dakika boyunca tekrar tetiklenmiyor.

Net etki: cold boot'ta network gecikse bile artık logged-out durumuna düşmüyorsun. Token gerçekten geçersiz olduğunda (sunucu 401/403 döndüğünde) düzgün şekilde kullanıcıyı OnboardingScreen'e yönlendiriyor.

## Bilinen sınırlar

- Detail modal'da "Ne yapar / Ne için" diye iki ayrı bölüm yok — mevcut `description` + risk explainer + warning + reference yeterince kapsayıcı. İhtiyaç olursa V.B'de `purpose?: string` + `mechanism?: string` opsiyonel alanları açılabilir.
- Auth retry exponential backoff toplam ~10 dakika dener; sonra durur. Kullanıcı window'a tekrar focus verdiğinde sıfırlanır ve yeniden başlar (focus throttle 1 min).
- Transient hata sırasında refresh token rotation kaçırılır — yeni token gelmezse eski token sonraki refresh'te kullanılır. Sunucu single-use token kullanıyorsa bu sorun olabilir; mevcut implementation single-use değil (refresh token validity > 30 gün), o yüzden güvenli.
