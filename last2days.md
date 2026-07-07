# Son 2 Gün — 5–7 Temmuz 2026

384 commit, v0.1.50 → v0.1.62 (+ yayınlanmamış 9 commit'lik sistem dalgası).

---

## 5 Temmuz — Paralel oturumlar + fleet + tasarım dili (161 commit, ~0.1.24 → 0.1.50)

- **Paralel oturumlar**: Chat değiştirmek artık koşan turn'ü öldürmüyor — oturumlar park edilip canlı geri alınıyor; dönüşte kaçırılan kısım mid-sentence bile kesintisiz replay ediliyor.
- **Fleet v3**: Her background task gerçek bir transcript chat'i aldı (canlı seyredilebilir), task geçmişi restart'a dayanıklı, biten task'a `/continue-bg` ve follow-up ile devam, sidebar'dan koşan task durdurma.
- **/tell**: Koşan bir background chat'e geçiş yapmadan mesaj gönderme (steering).
- **Canlı yazım görünümü**: Ajan dosya yazarken diff kartı açılıp satır satır büyüyor.
- **Tıklanabilir dosya referansları**: Mesajlardaki `path:line` kodları tek tıkla dosya peek'i açıyor.
- **Before/After kartı**: Design turlarında turn'ün ilk vs son ekran görüntüsü yan yana.
- **OS bildirimleri**: Task bitti/onay bekliyor/uzun turn tamamlandı — pencere odaksızken.
- **@terminal mention + auto-context**: Son terminal çıktısı ve (opsiyonel) semantik retrieval ajan bağlamına.
- **Öneri chip'leri**: Welcome ekranında workspace'ten türetilen görev önerileri.
- **/review-pr**: Derin ajan PR incelemesi, onaylı yorum gönderimi.
- **Mode pill emekliliği**: Mod değişimi slash-only (`/agent` `/design` `/plan`) — kullanıcı kararı.
- **Monokrom tema**: Gilt aksan emekli; aksan = her temanın en güçlü mürekkebi.

## 6 Temmuz (gece–sabah) — Koşan sürüm yağmuru (0.1.51 → 0.1.61)

- **Live Preview**: Rail'de canlı Preview sekmesi — dev server sniff (https + 0.0.0.0), dosya önizleme, runtime hata yakalama → tek tık düzeltme isteği, `/preview` komutu, kalıcı manuel URL'ler.
- **Çıktı kesilmesi bitti**: Model-farkındalıklı output cap (4096 truncation kalktı) + limitte kesilen turn otomatik devam.
- **Cursor-register rail**: Hover label pill'leri, yerinde morph'lanan overview menüsü, klasör ağacı, gömülü gerçek terminal (dedike PTY), gerçek tarayıcı sekmesi.
- **/undo + /redo**: Snapshot tabanlı geri alma — ajanın emniyet ağı.
- **/init**: Ajan workspace'in AGENTS.md'sini doğrulanmış komutlarla yazıyor.
- **Mid-stream kurtarma**: Bağlantı kopmalarında kısmi çıktı kurtarılıp turn otomatik sürüyor.
- **Apply butonu**: ASK modunda path-etiketli kod bloklarını tek tıkla diff onayına gönderme.
- **JSON onarımı**: Zayıf modellerin bozuk tool argümanları konservatif onarımla kurtarılıyor.
- **Gist paylaşımı**: Konuşmayı secret gist olarak paylaşma (gönderim öncesi secret temizliği).
- **Updater**: Yeni sürüm algısı ~gerçek zamanlı (5 dk poll + focus + resume).

## 6 Temmuz (sabah) — Tasarım maratonu (~60 commit)

- **Işık teması onarımı**: ~90 fonksiyonel renk kopyası + ~90 ham beyaz token'lara bağlandı — light temada görünmez olan aktif işaretler, drag glow, CTA'lar, skeleton'lar düzeldi.
- **Kayıp yüzeyler**: Toast stilleri (tamamen tanımsızdı), folded kod fade'i, snapshot scroll'u geri geldi.
- **Tek dil birleşmeleri**: Popover girişleri (5 yüzey), chevron dönüşü (8 yüzey), gölge token'ları, boş-durum fısıltısı (Newsreader italik), soldan-kırpılan dosya yolları (5 yüzey).
- **Yeni imzalar**: Composer düşünme çizgisi (turn koşarken üst kenarda süzülen ışıltı), drop ipucu, welcome giriş dalgası, skeleton dalgası.
- **Ölü CSS temizliği**: ~960 satır (iki dalga + kalıntı varyantlar).

## 6 Temmuz (öğlen) — Intent-Diff + v0.1.62 YAYINI

- **Intent-Diff**: Review Changes overlay'i diff'i NİYETE göre gruplar — "hata yönetimi eklendi (3 dosya)" tez kartları; load-bearing gruplar önce ve açık, düşük model güveni warning'le işaretli; ham diff bir toggle uzakta; her hata yolunda ham diff'e sessiz düşüş.
- **v0.1.62 yayınlandı**: 89 commit tek pakette — installer imzalı, tag'li, updater feed güncel.

## 6 Temmuz (akşam) — Sistem dalgası (yayınlanmamış 9 commit)

- **Context Göstergesi**: Composer'da modelin solunda kalıcı %N halkası (Codex tarzı); kök neden avı — göstergeyi besleyen TokenMeter hiç mount edilmemişti, store hep boştu.
- **Files Realtime**: Rail dosya ağacı git değişimlerini ve workspace geçişini anında takip ediyor.
- **Sessiz Tool Kartları**: Tek-satır onaylı 11 tool'da (delete_file vb.) gereksiz açılır gövde kalktı; hatalar yapılandırılmış hata kartı oldu (başlık + katlanır detay).
- **Hedefli Test Verify**: Ajan dokunduğu dosyaların testlerini bulup sadece o dilimi koşuyor (vitest/jest otomatik) — verify chip'leri artık davranışı da kanıtlıyor.
- **Completion Discipline**: Yarım dosyayla "tamam" deme ve anlamsız doğrulama kutlama ("TS dosyası yokken tsc geçti") yasağı sistem prompt'unda.
- **Katmanlı Compaction**: %60 dolulukta LLM'siz prune — özetleyen sıkıştırma çoğu oturumda hiç tetiklenmiyor.
- **Tool Telemetrisi**: Workspace-başı araç güvenilirlik metrikleri; sık başarısız araç için ajan prompt'una adaptif ipucu + Pulse'ta yeni kart.
- **Tehlike Kapısı**: `rm -rf`, force-push, `DROP TABLE` gibi felaket komutları bypass modda bile tek-seferlik onaya düşüyor (22 desen, 37 test).

---

**Toplam**: 8 yeni sistem özelliği + Intent-Diff + Live Preview + paralel oturumlar/fleet + ~35 tasarım commit'i; test tabanı 989 node + 187 web, tümü yeşil.
