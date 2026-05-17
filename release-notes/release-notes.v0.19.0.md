# v0.19.0 — Çoklu Monitör, Yeni Launcher'lar, Otomatik Geri Yükleme Noktası

Üç ayrı yön: True Stretch artık doğru ekranı hedefliyor, Boost & Play 5 yeni launcher'ı tanıyor, ve riskli tweak'ler kendi kurtarma ağını kuruyor.

## True Stretch — sadece birincil monitöre

Önceki sürüm SetDisplayConfig çağrısını her aktif ekrana uyguluyordu. Çoklu monitörlü kurulumlarda bu, oyun oynamadığın 16:9 ikinci ekranını da gereksiz yere "stretched" moduna sokuyordu.

Artık SetDisplayConfig sadece masaüstü konumu (0,0)'da olan kaynağa yazıyor — Windows'un birincil monitör tanımı bu. Snapshot/restore tüm pathler için aynen çalışıyor (savunmaya yönelik, kullanıcı kabloyu çıkarırsa sapma kalmasın diye).

## Boost & Play — beş yeni launcher

Riot Client + Epic dışında hiçbir launcher chain'i tanımıyorduk. Oyun launcher arkasından açılınca watcher 90s içinde game process göremezse "process gözlemlenemedi" verip tweak'leri geri alıyordu — Battle.net, Ubisoft, EA, Rockstar, GOG akışlarında bu sürekli oluyordu.

Artık detection sırasında exe yolundan launcher tanınıyor, Boost watcher launcher canlı olduğu sürece deadline'ı her 5 dk öteliyor:

- **Battle.net** — Battle.net.exe, BlizzardError.exe, Agent.exe (Overwatch 2, Warzone, Diablo IV, vb.)
- **Ubisoft Connect** — UbisoftConnect.exe, upc.exe (Rainbow 6, AC, vb.)
- **EA App / Origin** — EADesktop.exe, Origin.exe (Apex, Battlefield, vb.)
- **Rockstar Launcher** — Launcher.exe (GTA V, RDR2)
- **GOG Galaxy** — GalaxyClient.exe

20 dakikalık tavan korundu — launcher arkaplanda asılırsa tweak'ler süresiz kalmıyor.

## Sistem geri yükleme noktası — otomatik + manuel

İleri risk tweak'lerin (MSI mode, C-states off, mitigations off, vb.) gerçek BSOD potansiyeli var ve şu ana kadar tek geri dönüş yolu Vellum'un kendi yedek dosyalarıydı. Yedekler kayıt değerlerini geri yüklüyor ama Windows boot etmiyorsa onlara erişemezsin.

Artık ileri risk bir tweak uygulanmadan önce Windows sistem geri yükleme noktası otomatik oluşturuluyor. Saatte bir thrott le — arka arkaya 5 ileri risk tweak uygularsan tek snapshot alınıyor, Windows zaten 24 saatte bir geri yükleme noktasına izin verdiği için bu doğal.

**Ayarlar → Bakım ve dosyalar → Snapshot al** — manuel, anlık geri yükleme noktası al. Vellum dışında riskli iş yapacaksan kendi sigortanı koyabilirsin.

**Ayarlar → Tehlikeli bölge → Hepsini geri al** dialogu artık kaç tweak'in geri alınacağını başlığa yazıyor. Hiç uygulanmamışsa buton disabled — yanlışlıkla tıklamayı engeller.

## Diğer

- Game source labels: GameCard ve GameDetailModal yeni launcher etiketlerini gösteriyor (BATTLE.NET, UBISOFT, EA, ROCKSTAR, GOG)
- DetectedGame['source'] union'a yeni değerler eklendi (TypeScript paylaşılan tip)
