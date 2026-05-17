# True Stretch sessizce hata vermiyor artık

True Stretch tercihi açıkken Boost &amp; Play çalıştırınca özelliğin gerçekten uygulanıp uygulanmadığı belirsizdi. Artık her başarısızlık nedeni ekrana gelir, kullanıcı neyin neden olduğunu anında görür.

## Düzeltmeler

True Stretch'in atlama nedenleri artık net bir uyarı toast'ı olarak yüzeye çıkıyor: NVIDIA GPU yoksa, sürücü kayıt anahtarı bulunamazsa, yönetici yetkisi olmadan HKLM yazımı reddedilirse veya seans-sonu geri alma kapalıysa, uygulama sessizce atlamak yerine sebebini bildirir.

## Tasarım

- True Stretch artık modal'ın ortasında kapı gibi duran bir karta değil, alt aksiyon barında "Sadece bu seansta" toggle'ının hemen altına konumlanmış minimal bir satır
- Modal dikey olarak daha kısa, akış daha sade

## Küçük düzeltmeler

- AMD/Intel kullanıcıları için "yakında" disclaimer'ı kaldırıldı; True Stretch zaten yalnızca NVIDIA'da görünüyor
- Footer artık dar pencerelerde dikey, geniş pencerelerde yatay düzene geçiyor
