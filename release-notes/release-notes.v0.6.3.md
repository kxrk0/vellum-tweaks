# Editorial polish — bir baskı kalitesi geçişi

Vellum'un içine bir cilt eklendi: her sayfa artık bir bölüm gibi açılıyor, kenarlarda ince çizgiler var, alttaki içerik karanlığa erir gibi yumuşuyor. Hesabın sol panelin altında her zaman elinin altında. Aynı tema, daha sıkı detay.

## Alt çizgide eriyen içerik

Ana scroll alanı artık aşağı doğru transparan bir maskeyle bitiyor. İçerik aniden kesilmek yerine alt 88 piksel boyunca yumuşakça karanlığa karışıyor — daha fazlası olduğunu hissettiren, ama göz yormayan bir alt sınır.

## Editorial sayfa başlıkları

Her kategoride yeni bir başlık dili:

- Sol tarafta tek hairline ile dengelenmiş mono caps eyebrow ("AĞ", "OYUN", "GİZLİLİK", "TEMİZLİK", "AYARLAR")
- Sora display başlık — sürpriz bir kısımda italic gradient accent ("Daha *duyarlı bir* bağlantı", "Daha *az* iz", "Daha *sade bir* çekirdek")
- Daha geniş, soluk değil ama koyu olmayan, satır uzunluğu kontrol altında alt yazı

Aynı ritim Network, Gaming, System, Privacy, Cleanup, Services, Startup, Profiles ve Settings sayfalarına uygulandı.

## Sidebar = Vellum kimliği

Sol panelin altındaki widget artık işletim sistemi kullanıcını değil **Vellum hesabını** gösteriyor:

- OAuth avatarın (Google/Discord) ya da fallback gradient initials
- Hesap adın + Free/Premium rozeti + cihaz sayısı
- Yukarı doğru açılan dropdown menü: Hesap & Ayarlar, Site dashboard'u, Çıkış yap
- Her sayfada elinin altında — kimliğin daima görünür durumda

## Tweak kartı detay turu

- Tüm kartlara `vlm-bevel` ile baskı seviyesinde iç kenar ışıması
- Risk rozeti yeniden çizildi: ikon + label yerine glowing tinted dot + mono caps tipografi (GÜVENLİ / ORTA / İLERİ)
- Aktif kart hâlâ üst hairline + corner glow ile öne çıkıyor

## Küçük detaylar

- `.vlm-rule` ve `.vlm-rule-mauve` — sayfa içine inline hairline eklemek için CSS utility
- `.vlm-bevel` — herhangi bir kartın üst iç kenarına glassy ışıma ekleyen mask trick
- `.vlm-scroll-mask` — alt kenardaki yumuşak kaybolma maskesi
