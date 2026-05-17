# True Stretch sorununa net bir çözüm yolu

NVIDIA driver güncel olmasına rağmen "kayıt anahtarı bulunamadı" hatası alanlar için: aslında sorun driver değil, NVIDIA'nın per-monitor scaling subkey'lerini Control Panel'de scaling ayarı bir kez yapılana kadar oluşturmaması. Vellum artık bu üç durumu ayırıp her birine somut bir çözüm yolu gösteriyor.

## Düzeltmeler

True Stretch probe'u artık üç farklı "neden çalışmadı" durumunu birbirinden ayırıyor: driver state path yok, registry erişimi reddedildi, ya da en yaygın olan — path var ama henüz hiç scaling konfigürasyonu yok. Hepsinin remedy mesajı farklı.

En sık karşılaşılan "boş subkey" durumu için tek seferlik çözüm açık biçimde belirtiliyor: NVIDIA Control Panel'i aç, "Adjust desktop size and position" → Scaling sekmesi → "Full-screen" seç → Apply. Bu NVIDIA driver'ı per-monitor subkey'leri üretmeye zorlar; sonra Vellum True Stretch çalışır.

## Küçük düzeltmeler

- Yönetici yetkisi olmadan registry yazımı reddedilirse mesaj artık net olarak "Vellum'u yönetici olarak yeniden başlat" diyor
- Probe sonucu artık scaling.ts içinde tipli bir union (`'no-driver-key' | 'empty' | 'forbidden' | 'ok'`) — gelecekte modal'da pre-flight hint olarak da gösterilecek
