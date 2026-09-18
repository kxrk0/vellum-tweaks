import { CONTACT_EMAIL, CONTROLLER, type LegalDoc } from './legal';

/**
 * The same two documents in Turkish.
 *
 * Not a separate `/kvkk` page. KVKK does not ask for a document of its own — it
 * asks that the disclosure under Article 10 is actually made, in a language the
 * person reads. The operator is established in Türkiye, so a Turkish reader
 * getting an English-only policy is the gap; a third page saying the same
 * things a third time is not the fix.
 *
 * Section for section this mirrors `legal.ts`, and `legal-accuracy.test.ts`
 * fails if the two stop lining up — a translated policy that quietly falls a
 * section behind the one it translates is worse than no translation, because
 * the reader cannot tell.
 *
 * Where Turkish law wants something English law does not — the legal ground
 * under KVKK Article 5, how the data was collected, the rights listed in
 * Article 11 — it is folded into the matching section rather than bolted on.
 */

const SORUMLU_SATIRI =
  `Vellum Code'u ${CONTROLLER.name} işletmektedir; ${CONTROLLER.country}'de yerleşik bir ` +
  `gerçek kişidir ve bu sayfada anlatılan her şey bakımından veri sorumlusudur. ` +
  `Soru, talep ve şikâyetler için: ${CONTACT_EMAIL}.`;

export const PRIVACY_TR: LegalDoc = {
  title: 'Gizlilik',
  lede:
    'Vellum Code senin bilgisayarında çalışır. Bu sayfa, çalışmayan küçük kısım hakkında — web sitesi, isteğe bağlı hesap ve uygulamanın kendi başına sunucularımıza sorduğu birkaç şey.',
  updated: '2026-09-18',
  sections: [
    {
      heading: 'Veri sorumlusu kim',
      body: [
        SORUMLU_SATIRI,
        'Bu metin aynı zamanda 6698 sayılı Kişisel Verilerin Korunması Kanunu’nun 10. maddesi uyarınca aydınlatma yükümlülüğünü yerine getirir. İngilizce sürümü ile aynı olguları anlatır; ikisi arasında bir fark görürsen, yukarıdaki adrese yaz.',
      ],
    },
    {
      heading: 'Makineni hiç terk etmeyenler',
      body: [
        'Kaynak kodun, dosyaların, istemlerin ve sohbetlerin kendi bilgisayarında durur ve bize hiç gönderilmez. Seninle model arasında bizim bir sunucumuz yoktur: uygulama, senin yapılandırdığın API anahtarıyla doğrudan sağlayıcıyı çağırır ve o istek, onların şartları altında seninle onlar arasındadır.',
        'Masaüstü uygulamasında API anahtarların işletim sisteminin kendi şifrelemesiyle saklanır — Windows’ta Electron’un safeStorage’ı üzerinden DPAPI. Komut satırı aracı bilinçli olarak farklı ve daha zayıftır: anahtarları ~/.vellum/cli/secrets.json yolunda düz bir JSON dosyasına yazar; ev dizinini okuyabilen herkes okuyabilir, işletim sistemi izin veriyorsa 0600 kipiyle. Bu takas senin makinen için uygun değilse sağlayıcının ortam değişkenini kullan — CLI onu dosyaya tercih eder.',
      ],
    },
    {
      heading: 'Uygulamanın kendi başına sunucularımıza sordukları',
      body: [
        'İki istek senin değil, uygulamanın kendi yaptığı isteklerdir ve ikisi de bizim işlettiğimiz bir sunucuya ulaşır. Hiçbiri projelerinden bir şey taşımaz.',
      ],
      points: [
        'updates.vellumcode.com adresine güncelleme kontrolü — açılıştan on saniye sonra, ardından her beş dakikada bir, ayrıca pencere odağı geri kazandığında ve bilgisayar uyandığında. Uygulama sürümünü ve platformu gönderir; her HTTP isteği gibi IP adresini de o sunucuya bildirir.',
        'vellumcode.com adresinden eklenti mağazası listesi — mağaza açıkken en fazla otuz dakikada bir.',
        'İkisi de sıradan web istekleridir. Web sunucumuz, IP adresi içeren standart erişim kayıtlarını en fazla otuz gün tutar; bunlar hizmeti ayakta tutmak ve kötüye kullanımı incelemek için kullanılır.',
      ],
    },
    {
      heading: 'Ajanın, sen istediğinde üçüncü taraflara gönderebildikleri',
      body: [
        'Bazı araçlar tasarımı gereği internete çıkar ve gönderdikleri şey senin istediğin şeydir. Bizden geçmez.',
      ],
      points: [
        'Model istekleri, anahtarını yapılandırdığın sağlayıcıya gider — Anthropic, OpenAI, Google, DeepSeek, Groq, Ollama veya OpenRouter — ve konuşmayı, ajanın okuduğu dosya içeriğini taşır. Bunu bizim değil, onların gizlilik şartları yönetir.',
        'Web araması sorgunu DuckDuckGo’ya, o reddederse Brave’e gönderir; sayfa okuma ve ekran görüntüsü, senin ya da ajanın belirttiği adresi çeker.',
        'Yapılandırdığın her MCP sunucusu, o aracın çağrıldığı her şeyi alır. Hangisini kuracağını sen seçersin.',
      ],
    },
    {
      heading: 'Giriş yaparsan neleri saklıyoruz',
      body: [
        'Giriş yapmak isteğe bağlıdır ve uygulama onsuz da birebir aynı çalışır. Google ile giriş yaparsan veritabanımıza inenin tamamı şudur:',
      ],
      points: [
        'Google’ın döndürdüğü hâliyle adın, e-posta adresin ve profil görseli adresin.',
        'Google’ın girişin için ürettiği OAuth belirteçleri; kimlik doğrulama kütüphanesi bunları oturumun yeniden kurulabilmesi için saklar. Yalnızca temel profil kapsamını isteriz, başka hiçbir kapsam istemeyiz.',
        'Lisans etkinleştirmiş her cihazın kaydı: ona verdiğin bilgisayar adı, işletim sistemi, uygulama sürümü, en son ne zaman görüldüğü ve lisansının ne zaman dolacağı. Hesap sayfasının listelediği ve “iptal et”in üzerinde çalıştığı şey budur.',
        'Ücretli bir planın varsa planın.',
        'Hesap etkinlik geçmişi — giriş yapıldı, cihaz bağlandı, cihaz iptal edildi, cihaz yenilendi, plan değişti — “hesabıma ne oldu” sorusunu yanıtlayabilmen için. Bilinçli olarak IP adresi, tarayıcı bilgisi veya istek ayrıntısı tutmaz.',
        'Bir oturum çerezi; site bir sonraki ziyaretinde senin olduğunu bilsin diye.',
        'Hukuki sebep: bu veriler, talebin üzerine kurulan hesap sözleşmesinin kurulması ve ifası için gerekli olduğundan KVKK md. 5/2-c ve GDPR md. 6(1)(b) uyarınca; hizmetin güvenliğini sağlamak bakımından ise meşru menfaat kapsamında (KVKK md. 5/2-f, GDPR md. 6(1)(f)) işlenir. Tamamı, giriş yaptığın anda senin verdiğin bilgilerden ve uygulamanın kendi bildirdiği cihaz bilgisinden elektronik ortamda toplanır.',
      ],
    },
    {
      heading: 'Saklamadıklarımız',
      points: [
        'Projelerinden hiçbir şey: kod yok, dosya adı yok, istem yok, model yanıtı yok.',
        'API anahtarı yok. Onları hiç görmeyiz.',
        'Bu sitede analitik veya reklam izleyicisi yok, hiçbir üçüncü taraf betiği yok.',
        'Yukarıdaki temel profilin ötesinde Google verisi yok. Başka kapsam istemeyiz.',
      ],
    },
    {
      heading: 'Çerezler',
      body: [
        'Tek bir çerez, yalnızca giriş yaptıktan sonra kurulur ve oturumunu taşır; site bir sonraki sayfada seni tanısın diye. Hesabın çalışması için zorunludur, siteler arası takip veya reklam için kullanılmaz. Onaylanacak başka bir şey olmadığı için onay bandı da yoktur.',
      ],
    },
    {
      heading: 'Çökme ve kullanım raporları',
      body: [
        'Çökme raporları kendi bilgisayarındaki bir dosyaya yazılır ve yüklenmez: uygulamada bunları bir yere gönderen kod yoktur. Model isteklerinin denetim kaydı için de aynısı geçerlidir — üstveriyi ve istemin özetini (hash) tutar, istemin kendisini asla — ve senin diskinde kalır. Telemetri, Ayarlar → Gizlilik altında varsayılan olarak kapalıdır.',
      ],
    },
    {
      heading: 'Nerede ve ne kadar tutuluyor',
      body: [
        `Hesap veritabanı ve web sitesi ${CONTROLLER.country}’de bir sunucuda çalışır. Girişini Google işler; e-posta yönlendirmesini ve sitenin önündeki katmanı Cloudflare yürütür. Bu ikisi, kendi şartları uyarınca veriyi ${CONTROLLER.country} dışında da işleyebilir; bu, KVKK md. 9 anlamında yurt dışına aktarım oluşturur ve hesap açmanla birlikte bu işlemenin gerçekleştiğini bilerek kabul etmiş olursun. Bunun dışında hiç kimseyle bir şey paylaşılmaz.`,
        'Hesap verilerin hesap durdukça saklanır ve silinmesini istediğinde silinir. Web sunucusu erişim kayıtları en fazla otuz gün tutulur. Bir cihaz kaydı, hesap geçmişi dürüst kalsın diye iptalden sonra da durur ve hesapla birlikte gider.',
      ],
    },
    {
      heading: 'Haklarınız',
      body: [
        'KVKK md. 11 ve GDPR uyarınca: hakkında ne tutulduğunu öğrenebilir, düzeltilmesini, silinmesini veya yok edilmesini isteyebilir, taşınabilir bir kopyasını alabilir, işlenmesine itiraz edebilir, işlenmesini kısıtlatabilir, ve işlemenin kanuna aykırı olduğunu düşünüyorsan zararının giderilmesini talep edebilirsin. Kaydolduğun adresten yaz, yapılır — form yok, ücret yok.',
        'Hesabı silmek yukarıda sayılan her şeyi kaldırır. Tek bir cihazı iptal etmek ise yalnızca o makinenin lisansını yenilemesini durdurur, gerisine dokunmaz.',
        'Aldığın yanıt seni tatmin etmezse ulusal veri koruma otoritesine şikâyette bulunabilirsin — Türkiye’de Kişisel Verileri Koruma Kurumu (KVKK), AB veya Birleşik Krallık’ta kendi denetim makamın.',
      ],
    },
    {
      heading: 'Yaş',
      body: [
        'Bu bir geliştirici aracıdır ve çocuklara yönelik değildir. 16 yaşın altındaysan — ya da ülken veri işlemeye rıza için daha yüksek bir yaş belirliyorsa o yaşın altındaysan — hesap açma.',
      ],
    },
    {
      heading: 'Değişiklikler',
      body: [
        'Bu sayfa esaslı biçimde değişirse yukarıdaki tarih de değişir. Sitenin derlendiği depoda bu dosyanın geçmişi herkese açıktır; yani bir değişiklik güvenilmek yerine okunabilir.',
      ],
    },
  ],
};

export const TERMS_TR: LegalDoc = {
  title: 'Şartlar',
  lede:
    'Kısa, çünkü ürün kendi çalıştırdığın bir program ve bir plan taşıyan bir hesaptan ibaret.',
  updated: '2026-09-18',
  sections: [
    {
      heading: 'Bunu kim sunuyor',
      body: [
        `Vellum Code'u ${CONTROLLER.name} işletmektedir; ${CONTROLLER.country}'de yerleşik bir gerçek kişidir ve sözleşmeyi kurduğun taraftır. İletişim: ${CONTACT_EMAIL}.`,
      ],
    },
    {
      heading: 'Yazılım',
      body: [
        'Vellum Code, MIT lisansı altında yayımlanır. Bu lisansın şartları altında kullanabilir, değiştirebilir ve dağıtabilirsin; şartların tamamı kaynak kodla birlikte gelir. Bu sayfadaki hiçbir madde, MIT lisansının yazılım üzerinde sana verdiği hakları daraltmaz.',
      ],
    },
    {
      heading: 'İsim ve marka bu lisansa dâhil değildir',
      body: [
        'MIT lisansı kodu kapsar. “Vellum Code” adı, V markası, kelime markası ve bu sitenin görünümü üzerinde hiçbir hak vermez; bunlar saklıdır. Çalışmanın Vellum Code üzerine kurulu olduğunu ya da onunla uyumlu olduğunu, bizim yaptığımız veya onayladığımız izlenimini vermeyecek biçimde söyleyebilirsin. Bir fork’a ya da ürüne bu ismi veremez, markayı kendi markanmış gibi kullanamaz ve değiştirilmiş bir derlemeyi bu isimle yayımlayamazsın.',
      ],
    },
    {
      heading: 'Senin sağlayıcın, senin faturan',
      body: [
        'Uygulama, senin yapılandırdığın API anahtarlarını kullanır. Anthropic, OpenAI, Google, DeepSeek, Groq, Ollama veya OpenRouter ile ne harcarsan seninle onlar arasındadır, onların şartlarına tabidir ve bizim bir payımız yoktur — model erişimini yeniden satmayız ve kullanımını göremeyiz.',
      ],
    },
    {
      heading: 'Hesap',
      body: [
        'Hesap isteğe bağlı ve ücretsizdir. Planını makineler arasında taşır, başka bir şey yapmaz. Giriş yaptığın Google hesabından ve o hesap altında yapılanlardan sen sorumlusun.',
        'Hizmete ya da başkalarına saldırmak, izinli olmadığın sistemlere girmek, hukuka aykırı içerik geçirmek veya sınırlarını otomatik yollarla aşmak için kullanma. Bunlardan birini yapan bir hesap bildirimsiz kapatılabilir; bunun dışında hesabını istediğin zaman kapatabilirsin ve biz bir hesabı sonlandırmadan önce makul süre önceden haber veririz.',
      ],
    },
    {
      heading: 'Ajanın dosyalarına yaptıkları',
      body: [
        'Ajan dosyaları düzenler, komut çalıştırır ve onayladığın eylemleri yapabilir. İzin kipini — sormayı bırakan kip dâhil — sen seçersin. Sürüm kontrolü kullan ve önerdiğini incele: kendi bilgisayarında, kendi hesabın altında ne çalıştığından sen sorumlusun.',
      ],
    },
    {
      heading: 'Garanti yok',
      body: [
        'Yazılım ve web sitesi, olduğu gibi, hiçbir garanti verilmeksizin sunulur ve kullanımlarından doğan zarardan sorumlu değiliz — MIT lisansının belirttiği aynı feragat, web sitesi ve hesap hizmeti için de geçerlidir. Buradaki hiçbir madde, kanunun sınırlandırılmasına izin vermediği sorumluluğu sınırlandırmaz ve tüketicinin yaşadığı ülkenin emredici hukukundan doğan haklarını ortadan kaldırmaz.',
      ],
    },
    {
      heading: 'Hizmet değişebilir',
      body: [
        'Özellikler değişebilir veya geri çekilebilir; ücretsiz bir hizmet sonlandırılabilir. Ücretli bir plan etkileniyorsa olmadan önce söyleriz.',
      ],
    },
    {
      heading: 'Hangi hukuk uygulanır',
      body: [
        `Bu şartlar ${CONTROLLER.country} hukukuna tabidir ve ${CONTROLLER.country} mahkemeleri yetkilidir — tüketici olduğun hâlde, yaşadığın ülkenin koruması ve mahkemeleri saklı kalır.`,
      ],
    },
    {
      heading: 'Değişiklikler',
      body: [
        'Bu şartlar değişebilir; yukarıdaki tarih en son ne zaman değiştiklerini söyler. Değişiklikten sonra hizmeti kullanmaya devam etmek kabul anlamına gelir.',
      ],
    },
  ],
};
