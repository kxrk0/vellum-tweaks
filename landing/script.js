/* ============================================================================
   Vellum Code — landing page behaviour
   ----------------------------------------------------------------------------
   No framework, no build step. Four small jobs:

     1. Theme switcher  — the app's three real themes (graphite / paper / ink).
     2. Language switch — English is authored in the HTML; Turkish lives in the
                          dictionary below and is applied over a DOM snapshot.
     3. The hero turn   — CSS runs the animation; this only starts and replays it.
     4. Chrome          — scroll progress, sticky nav, drawer, reveals, copy.
   ========================================================================== */

(() => {
  'use strict';

  /* ------------------------------------------------------------------ i18n --
     English is the authored source of truth: on boot we snapshot the original
     innerHTML of every [data-i18n] node, so switching back is lossless and a
     missing key silently falls back to English instead of blanking the page. */

  const TR = {
    'nav.window': 'Agents Window',
    'nav.features': 'Özellikler',
    'nav.intent': 'Intent-Diff',
    'nav.design': 'Design modu',
    'nav.fleet': 'Fleet',
    'nav.cli': 'CLI',
    'nav.faq': 'SSS',
    'nav.context': 'Bağlam motoru',
    'nav.safety': 'Güvenlik katmanları',
    'nav.config': 'Yapılandırma',
    'nav.themeAria': 'Tema',
    'nav.langAria': 'Dil',
    'nav.download': 'İndir',
    'nav.menu': 'Menü',

    'hero.title1': 'Her adımı görünen',
    'hero.title2': 'bir ajan.',
    'hero.lede':
      'Vellum Code projeni okur, değişikliği yapar, doğrular ve geri raporlar — tüm süreç gözünün önünde. GUI\u2011first ve local\u2011first, MCP\u2011native, yedi sağlayıcı ve aynı beyni paylaşan bir CLI.',
    'hero.cta1': 'Windows için indir',
    'hero.cta2': "Agents Window'u gör",
    'hero.note1': 'İmzalı kurulum · uygulama içi otomatik güncelleme',
    'hero.note2': 'VSCode gerekmez',
    'hero.note3': 'Anahtarların kendi makinende kalır',
    'hero.cue': 'İş başında gör',

    'app.local': 'yerel',
    'app.turn': 'tur çalışıyor',
    'app.sessions': 'Oturumlar',
    'app.s1': "Upload'a hız sınırı",
    'app.live': 'canlı',
    'app.s2': "Build'i ESM'e taşı",
    'app.s3': 'Sidebar klavye gezinmesi',
    'app.fleet': "Fleet · worktree'ler",
    'app.pulse': 'Pulse',
    'app.settings': 'Ayarlar',
    'app.ask': 'POST /api/upload rotasına hız sınırı ekle ve testlerle kapsa.',
    'app.reason':
      "Önce rotayı, sonra middleware zincirini okuyorum — sınırlayıcı body parser'dan önce olmalı.",
    'app.changed': '4 dosya değişti',
    'app.placeholder': 'Sor ya da bağlam için @codebase yaz…',
    'app.replay': 'Turu yeniden oynat',

    'stats.v.dt': 'Sürüm',
    'stats.v.dd': 'İmzalı kurulum, otomatik güncellenen',
    'stats.p.dt': 'Sağlayıcı',
    'stats.p.dd': 'Her biri için tek anahtar — kendi anahtarın',
    'stats.t.dt': 'Yeşil test',
    'stats.t.dd': '989 main · 187 renderer',
    'stats.l.dt': 'Lisans',
    'stats.l.dd': 'Local-first, anahtarlar OS şifreli',

    'features.eyebrow': 'Neler yapıyor',
    'features.title': 'Her şey görünür.',
    'features.lede':
      'Projeni okuyan, değişikliği yapan, doğrulayan ve raporlayan chat-first bir ajan — tüm operasyon ekranda. Kara kutu yok, sessiz düzenleme yok.',

    'f1.t': 'Agents Window',
    'f1.p':
      "Katlanabilir sol sidebar, ortada chat kolonu ve 40px'lik ikon şeridine daralan sağ tool rail. Bağlam çubuğu workspace, branch ve runner'ları tam composer'ın yanına sabitler.",
    'f1.pill': 'Cursor ayarında kabuk',

    'f2.t': 'Changes paneli',
    'f2.p':
      "Working tree'yi incelenebilir bir yüzey olarak sunar: staged ve unstaged gruplar, hunk bazında stage · unstage · discard, untracked önizlemeleri ve seçimine saygı duyan deterministik branch-and-commit.",
    'f2.pill': 'Hunk veya dosya → chat',

    'f3.t': 'Paralel oturumlar',
    'f3.p':
      "Chat değiştirmek koşan turu asla öldürmez. Arka planda amber bir nokta ve live-tail hover'ı ile akmaya devam eder — döndüğünde cümlenin ortasından yakalarsın.",
    'f3.pill': '/tell geçiş yapmadan yönlendirir',

    'f4.t': 'Ajan döngüsü, açıkta',
    'f4.p':
      'Streaming tool çağrıları ve ajan yazarken dosyanın tool kartı içinde büyüdüğünü izlediğin live-writing görünümü. Duvara çarpmadan auto-compact, tur sonunda kanıt chip\'leriyle auto-verify, her biten turda "N dosya değişti" chip\'i, takılma tespiti, wall-clock watchdog ve sağlayıcı failover\'ı.',
    'f4.pill1': 'Live-writing görünümü',
    'f4.pill2': 'Auto-verify',
    'f4.pill3': 'Failover',

    'f5.t': 'Güvenilir uygulama',
    'f5.p':
      "Dosya kaydığında hızlı modelle yeniden çıpalama yapan SEARCH/REPLACE düzenlemeleri, tanılamaları composer'da gösteren tsserver shadow ön kontrolü ve reject-with-instruction: diff overlay'e nasıl yapılması gerektiğini söyle, tekrar deneme buna uyar.",
    'f5.pill1': 'Shadow ön kontrol',
    'f5.pill2': 'Açıklamayla reddet',

    'f6.t': 'Live Preview',
    'f6.p':
      "Rail'de gerçek bir tarayıcı paneli. Dev-server URL'leri terminal çıktısından yakalanır, runtime hataları toplanır ve her biri tek tık düzeltme isteğine dönüşür.",

    'f7.t': '/undo ve /redo',
    'f7.p':
      "Tüm workspace için snapshot tabanlı geri alma — kodlama ajanının emniyet ağı ve seninki. Snapshot geri yüklemek ajanın okuma durumunu geçersiz kılar, böylece asla bayat bir resimle çalışmaz.",

    'f8.t': 'Kokpit ekstraları',
    'f8.p':
      'Onaylı gönderim kapılı derin PR incelemesi, /fix-tests yeşillendirme döngüsü, churn ve git durumundan türetilen welcome ekranı görev önerileri, sekme değiştirdiğinde OS bildirimleri ve kendi düzeltmelerinden damıtılan hafıza önerileri.',

    'intent.eyebrow': 'İnceleme',
    'intent.title': 'Ne demek istediğini söyleyen bir diff.',
    'intent.lede':
      'Intent-Diff ajanın değişikliklerini dosyaya göre değil amaca göre gruplar. Kırmızı-yeşil bir duvar değil, tezler okursun — "hata yönetimi eklendi (3 dosya)".',
    'intent.c1':
      '<strong>Yük taşıyan gruplar önce</strong> ve açık. Özelliği gerçekten taşıyan değişiklikler, gördüklerindir.',
    'intent.c2':
      "<strong>Düşük güvenli gruplar uyarıyla işaretlenir</strong>, böylece zayıf bir modelin tahmini düzenli bir özetin içinde saklanmaz.",
    'intent.c3':
      '<strong>Ham diff bir toggle uzakta</strong> — ve her hata yolu sana yanlış bir hikâye göstermek yerine sessizce ona düşer.',
    'intent.bar': 'Değişiklikleri incele · feat/rate-limit',
    'intent.byIntent': 'Niyete göre',
    'intent.raw': 'Ham diff',
    'intent.g1': 'Upload rotasına hız sınırı eklendi',
    'intent.g2': 'Yeni sınır için test kapsamı',
    'intent.g3': 'Pencere ve istek tavanı env üzerinden bağlandı',
    'intent.low': 'düşük model güveni',

    'design.eyebrow': 'Design modu',
    'design.title': 'Ajan yaptığı şeye bakar.',
    'design.lede':
      'Design modu "görmeyi" hoş bir fikir olmaktan çıkarıp katı bir protokole dönüştürür. Her UI değişikliğinde ajan sonucun ekran görüntüsünü alır, senin yazılı standartlarına göre yargılar ve geçene kadar yineler.',
    'design.c1':
      '<strong>Her UI değişikliğinden sonra ekran görüntüsü</strong> — ajan hiç bakmadığı bir görsel değişikliği iddia edemez.',
    'design.c2':
      '<strong><span class="mono">.vellum/taste.md</span> dosyasına göre yargılanır</strong> — tasarım standartların sistem prompt\'una enjekte edilir ve rubrik olarak kullanılır. Boşluk, kontrast, durumlar, hareket.',
    'design.c3':
      '<strong>Biten turda before/after makbuzu</strong>: turun başı ve sonu, yan yana, sonuçla birlikte.',
    'design.bar': 'Design turu · makbuz',
    'design.pass': 'taste.md karşılandı',
    'design.before': 'Tur başı',
    'design.after': 'Tur sonu',
    'design.a1': 'boşluk 6px — grid dışı',
    'design.a2': 'ikincil metinde kontrast 3.1:1 — başarısız',
    'design.a3': 'boşluk 8px — grid üstünde',
    'design.a4': 'kontrast 7.4:1 — geçti',

    'fleet.eyebrow': 'Fleet',
    'fleet.title': 'Gerçekten izleyebildiğin arka plan işi.',
    'fleet.lede':
      "Her fleet görevi kendi git worktree'sinde, gerçek ve arşivlenmiş bir chat ile koşar — güvenmek zorunda olduğun bir spinner değil. Geçmiş restart'lara dayanır, follow-up'lar aynı worktree'yi devralır ve dağıtım mod farkındadır.",
    'fleet.c1':
      "<strong>Koşan her görevde canlı log ve diff overlay'leri</strong>, iş laptop'ını aştığında remote runner'lar.",
    'fleet.c2':
      "<strong>Uçtan uca PR'lar</strong> — diff'i incele, sonra doğrudan görev satırından merge et ya da Create PR. Push-first, gh destekli.",
    'fleet.c3':
      '<strong>Worktree izolasyonu</strong>, böylece dört ajan birbirinin working tree\'sine basmadan dört branch\'i düzenleyebilir.',
    'fleet.bar': 'Fleet · .git/worktrees',
    'fleet.running': 'koşuyor',
    'fleet.ready': "merge'e hazır",
    'fleet.done': 'bitti · 8d 12s',
    'fleet.needs': 'inceleme gerekli',

    'ctx.eyebrow': 'Bağlam motoru',
    'ctx.title': 'Sen anlatmadan codebase\'i bilir.',
    'ctx.lede':
      'Repona kurulu semantik bir index — tree-sitter ayrıştırma artı embedding\'ler — açık ve incelenebilir bir bağlam yığınını besler. Modelin ne aldığını her zaman görebilirsin.',
    'ctx.1t': 'Kontrolündeki retrieval',
    'ctx.1p':
      'Auto-context retrieval isteğe bağlıdır, asla sürpriz olmaz. Project DNA, workspace başına hafıza ve yüksek churn risk sinyali sistem prompt\'unda taşınır; böylece ajan hangi dosyaların yük taşıdığını dokunmadan önce bilir.',
    'ctx.2t': 'Bir anlam taşıyan mention\'lar',
    'ctx.2p':
      '<span class="mono">@codebase</span> semantik index\'te arar, <span class="mono">@docs</span> işaret ettiğin dokümanları çeker, <span class="mono">@terminal</span> son gerçek çıktıyı devreder. Kurallar CLAUDE.md ve AGENTS.md\'den kademeli gelir.',

    'safety.eyebrow': 'Güvenlik katmanları',
    'safety.title': 'Etrafı çevrili özerklik.',
    'safety.lede':
      'Bir ajan, çalışır bırakılması ne kadar güvenliyse o kadar faydalıdır. Buradaki her katman main process\'te gerçek bir kapı, bir uyarı etiketi değil.',
    's.1t': 'Diff onay kuyruğu',
    's.1p':
      'Düzenlemeler incelenebilir diff\'ler olarak kuyruğa girer. Onayla, reddet ya da tekrar denemenin uyması gereken bir açıklamayla reddet.',
    's.2t': 'İzin kuralları',
    's.2p':
      '<span class="mono">.vellum/permissions.yaml</span> içinde tool ve komut deseni bazında allow / ask / deny — glob eşleşmeli, bir şey koşmadan önce kontrol edilir.',
    's.3t': 'Tehlike kapısı',
    's.3p':
      '22 felaket komut deseni — özyinelemeli silme, force-push, tablo düşürme — bypass modunda bile tek seferlik onaya düşer.',
    's.4t': 'Gizlilik redaktörü',
    's.4p':
      'Bir egress allowlist artı gönderim öncesi temizlik. Paylaşılan transcript\'ler makineden çıkmadan önce secret\'lardan arındırılır.',
    's.5t': 'Salt okunur klasörler',
    's.5p':
      'Bir referans repoyu salt okunur ekle; path-traversal\'a karşı sertleştirilmiş workspace servisi onu öyle tutar.',
    's.6t': 'Yalnızca loopback API',
    's.6p':
      '<span class="mono">vellum serve</span> 127.0.0.1\'e bearer token\'larla bağlanır. LAN\'ında dinleyen hiçbir şey yok.',
    'safety.gate':
      'Tek seferlik onay için durduruldu — onaylar bypass edilmiş olsa bile.',

    'cli.eyebrow': 'İki yüzey, tek beyin',
    'cli.title': 'Aynı ajan, istediğinde headless.',
    'cli.lede':
      "Masaüstü uygulaması ve CLI aynı motoru, aynı workspace config'ini ve aynı izinleri paylaşır. CI'da script'le ya da TUI'de yaşa — senin seçimin, yeniden yazım değil.",
    'cli.c1':
      '<strong>ink üzerine kurulu interaktif bir TUI</strong> — terminalden hiç çıkmak istemeyenler için.',
    'cli.c2':
      "<strong>NDJSON'lu tek seferlik mod</strong>, böylece bir ajan turu pipeline'ında sadece bir adım olur.",
    'cli.c3':
      '<strong><span class="mono">vellum doctor</span></strong> bir şey ters koktuğunda sağlayıcılar, index ve workspace için sağlık anlık görüntüsü verir.',
    'cli.d1': 'İnteraktif TUI — varsayılan. Terminalinde tam ajan döngüsü.',
    'cli.d2':
      'Tek seferlik, etkileşimsiz. <span class="mono">--json</span> NDJSON akıtır, satır başına bir olay.',
    'cli.d3': "127.0.0.1 üzerinde bearer token'lı localhost HTTP API'si.",
    'cli.d4':
      '<span class="mono">.vellum/</span> iskeletini kurar — mcp, rules, skills, taste.md, env.yaml.',
    'cli.d5': 'Sağlık anlık görüntüsü: sağlayıcılar erişilebilir, index taze, workspace sağlam.',

    'prov.eyebrow': 'Sağlayıcılar',
    'prov.title': 'Kendi anahtarını getir.',
    'prov.lede':
      "Tek ajan döngüsünün arkasında yedi sağlayıcı; biri takıldığında otomatik failover. Bulut frontier modeller ya da yerel bir Ollama kutusu — ajan hangisi olduğunu önemsemez.",
    'prov.note':
      "Anahtarlar OS seviyesinde şifrelemeyle saklanır — Windows'ta DPAPI — asla düz JSON'da değil. Hiçbir şey bir Vellum sunucusundan geçmez, çünkü öyle bir sunucu yok.",
    'prov.cardT': 'Tasarımı gereği local-first',
    'prov.cardP':
      'Oturumlar, snapshot\'lar, semantik index ve görev geçmişi yerel bir SQLite veritabanında yaşar. Dışarı çıkan tek trafik, istediğin istektir ve egress allowlist\'ten geçer.',

    'cfg.eyebrow': 'Workspace yapılandırması',
    'cfg.title': 'Ajana öğreten bir repo.',
    'cfg.lede':
      'Ajanın projen hakkında bilmesi gereken her şey commit\'lenmiş bir <span class="mono">.vellum/</span> dizininde yaşar. İncelenebilir, diff\'lenebilir ve CLI dahil tüm ekiple paylaşılır.',
    'cfg.th1': 'Dosya',
    'cfg.th2': 'Amaç',
    'cfg.r1':
      'Tasarım standartların — sistem prompt\'una enjekte edilir ve UI ekran görüntülerini yargılamak için kullanılır.',
    'cfg.r2':
      "Worktree kurulum komutları, ek izinli host'lar (ekran görüntüleri için localhost dahil), ortam değişkenleri.",
    'cfg.r3': 'Tool ve komut deseni bazında allow / ask / deny kuralları.',
    'cfg.r4':
      "stdio veya SSE üzerinden MCP sunucuları — ajanın çağırabileceği tool'lar ve kaynaklar.",
    'cfg.r5': "Yol kapsamlı prompt kuralları, yalnızca ilgili oldukları yerde uygulanır.",
    'cfg.r6': "Ajanın talep üzerine yükleyebileceği projeye özel skill'ler.",
    'cfg.r7':
      'Katman ve import kuralları, diff anında doğrulanır; böylece bir düzenleme sınırlarını sessizce bozamaz.',

    'pr.eyebrow': 'Neden böyle yapıldı',
    'pr.title': 'Tanıdık kabuk. Daha geniş hedef.',
    'pr.lede':
      'Cursor sınıfı bir editörde yaşıyorsan pencere sana ev gibi gelir. Altındaki şey autocomplete\'in ötesini hedefliyor: gözetime alabileceğin, script\'leyebileceğin, izole edebileceğin ve denetleyebileceğin bir ajan — kendi makinende, kendi anahtarlarınla, kendi kurallarınla.',
    'pr.1t': 'Varsayılan olarak görünür',
    'pr.1p':
      "Tool çağrıları akar, dosyalar yazıldıkça büyür ve biten her tur kendi kanıtını taşır. Güven ekranda, tur tur kazanılır.",
    'pr.2t': 'Local-first, BYOK',
    'pr.2p':
      "Oturumların, index'in ve anahtarların diskinde kalır. İstek yolunda bir Vellum bulutu yok — çünkü bir Vellum bulutu yok.",
    'pr.3t': 'MCP-native',
    'pr.3p':
      "Model Context Protocol birinci sınıf bir vatandaş, sonradan eklenen bir plugin değil. Kendi tool'larını, kaynaklarını ve prompt'larını bağla.",
    'pr.4t': 'İki yüzey, tek beyin',
    'pr.4p':
      "GUI ve CLI motoru, config'i ve izin modelini paylaşır. Gözettiğin ajanın aynısını otomatikleştir.",
    'pr.5t': 'İncelenebilir, sihir değil',
    'pr.5p':
      "Hiçbir şey sessizce yere inmez. Diff'ler niyete göre gruplanır, onay kapısından geçer ve snapshot ile geri alınabilir.",
    'pr.6t': 'Genişletmek senin elinde',
    'pr.6p':
      "MIT lisanslı, config güdümlü ve kendi mimarisi konusunda dürüst. Fork'la, standartlarını öğret, ekibine gönder.",

    'cta.title': 'Bir repoya doğrult.',
    'cta.lede':
      'Masaüstü uygulamasını kur, <span class="mono">vellum init</span> çalıştır ve ona ilk görevi ver. Bundan sonra yaptığı her şeyi sana gösterecek.',
    'cta.b1': 'Kurulumu indir',
    'cta.b2': 'Repoya göz at',
    'cta.note': 'Sonrasında uygulama içi otomatik güncelleme',

    'faq.eyebrow': 'SSS',
    'faq.title': 'Önemli olan sorular.',
    'faq.q1': 'Aboneliğe ihtiyacım var mı?',
    'faq.a1':
      'Hayır. Vellum Code MIT lisanslı ve ücretsiz. Kendi sağlayıcı anahtarını getirir ve doğrudan o sağlayıcıya ödersin — ya da yerel bir Ollama modeline yönlendirip hiç ödemezsin.',
    'faq.q2': 'VSCode gerekiyor mu?',
    'faq.a2':
      'Hayır. Kendi kabuğu, editör paneli, gömülü terminali ve tarayıcısı olan bağımsız bir Electron masaüstü uygulaması. Kurulacak bir extension host yok ve hiçbir yerde VSCode bağımlılığı yok.',
    'faq.q3': 'Kodum bir yere gönderiliyor mu?',
    'faq.a3':
      "Yalnızca yapılandırdığın model sağlayıcısına ve yalnızca turun ihtiyaç duyduğu kadar. Gizlilik redaktörü secret'ları çıkmadan önce temizler, egress allowlist host'ları kısıtlar ve yolda Vellum'un işlettiği bir sunucu yok.",
    'faq.q4': 'Yerel model çalıştırabilir miyim?',
    'faq.a4':
      'Evet — Ollama birinci sınıf bir sağlayıcı. Bulut modellerle karıştır: ucuz ve hacimli işi yerele yönlendir, zor turları bir frontier modele yükselt.',
    'faq.q5': 'Aynı anda iki görevi nasıl yönetiyor?',
    'faq.a5':
      "Sen başka bir oturumda çalışırken biri akmaya devam eder ve fleet arka plan görevlerini izole git worktree'lerinde koşturur. Her fleet görevi gerçek bir arşivlenmiş chat alır, yani inceleyemeyeceğin bir yerde hiçbir şey olmaz.",
    'faq.q6': 'Çok büyük repolar ne olacak?',
    'faq.a6':
      "Bağlam motoru ağacı prompt'a tıkmak yerine semantik olarak index'ler. Auto-context retrieval isteğe bağlıdır, katmanlı compaction herhangi bir özetleme olmadan önce %60 dolulukta budar ve ek repoları salt okunur referans olarak ekleyebilirsin.",

    'foot.about':
      'GUI-first agentic coding uygulaması. Çok sağlayıcılı, MCP-native, local-first — sıcak grafit üzerine monokrom mürekkep.',
    'foot.product': 'Ürün',
    'foot.docs': 'Dokümanlar',
    'foot.readme': 'README',
    'foot.cli': 'CLI referansı',
    'foot.arch': 'Mimari',
    'foot.changelog': 'Değişiklik günlüğü',
    'foot.get': 'Edin',
    'foot.releases': 'Sürümler',
    'foot.repo': 'Kaynak',
    'foot.issues': 'Sorunlar',
    'foot.license': 'MIT Lisansı',
  };

  const STORE_THEME = 'vellum-landing-theme';
  const STORE_LANG = 'vellum-landing-lang';
  const THEME_COLORS = { graphite: '#151515', paper: '#ECEAE3', ink: '#000000' };

  const root = document.documentElement;
  const metaTheme = document.querySelector('meta[name="theme-color"]');

  const read = (key, fallback) => {
    try {
      return localStorage.getItem(key) || fallback;
    } catch {
      return fallback;
    }
  };

  const write = (key, value) => {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* private mode — the page still works, it just forgets */
    }
  };

  /* ---------------------------------------------------------------- theme -- */

  function setTheme(name) {
    if (!THEME_COLORS[name]) name = 'graphite';
    root.dataset.theme = name;
    document
      .querySelectorAll('[data-theme-set]')
      .forEach((btn) =>
        btn.setAttribute('aria-pressed', String(btn.dataset.themeSet === name))
      );
    if (metaTheme) metaTheme.setAttribute('content', THEME_COLORS[name]);
    write(STORE_THEME, name);
  }

  document.querySelectorAll('[data-theme-set]').forEach((btn) => {
    btn.addEventListener('click', () => setTheme(btn.dataset.themeSet));
  });

  /* ----------------------------------------------------------------- i18n -- */

  // Snapshot the authored English before anything can overwrite it.
  const english = new Map();
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    english.set(el, el.innerHTML);
  });

  const englishAria = new Map();
  document.querySelectorAll('[data-i18n-aria]').forEach((el) => {
    englishAria.set(el, el.getAttribute('aria-label') || '');
  });

  /* ------------------------------------------------------------- headline --
     The hero headline types itself out.

     `build()` freezes each line into one span per glyph, all of them hidden by
     opacity — not removed from the flow — so the line's final width is reserved
     before the first character lands. Nothing reflows as the text arrives, the
     two lines never shuffle sideways, and the underline has a stable box to
     sweep across. Each line carries a caret that rides the writing head and
     then retires, because a caret that never stops reads as unfinished.

     It types whatever i18n left in the node, so switching language re-types the
     new headline instead of leaving the old one half-drawn. Defined before
     `setLang` so the restart below can never run against a dead binding. */

  const headline = (() => {
    const lines = Array.from(document.querySelectorAll('.hero h1 .tw-line'));
    if (!lines.length) return { booted: false, arm() {}, restart() {} };

    const TYPE_MS = 46; // per glyph
    const PAUSE = {
      ',': 130,
      ';': 160,
      ':': 160,
      '—': 190,
      '–': 190,
      '.': 300,
      '!': 300,
      '?': 300,
      '…': 300,
    };
    const LINE_MS = 150; // beat between the two lines
    const START_MS = 240; // let the first paint land
    const HOLD_MS = 1100; // the caret blinks on the finished line, then goes
    const FONT_GUARD_MS = 1200; // never let a stalled webfont eat the headline

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let timers = [];
    let wake = [];
    let token = 0;

    /** Cancel an in-flight run and release everything waiting on it. */
    function stop() {
      timers.forEach(clearTimeout);
      timers = [];
      wake.splice(0).forEach((resolve) => resolve());
      token += 1;
    }

    function sleep(ms) {
      return new Promise((resolve) => {
        wake.push(resolve);
        timers.push(setTimeout(resolve, ms));
      });
    }

    function build() {
      for (const line of lines) {
        // textContent survives a restart: the caret span is empty and the glyph
        // spans concatenate back to the same string.
        const text = line.textContent.replace(/\s+/g, ' ').trim();
        line.textContent = '';

        const chars = document.createElement('span');
        chars.className = 'tw-chars';
        for (const glyph of text) {
          const span = document.createElement('span');
          span.className = 'tw-ch';
          span.textContent = glyph;
          chars.appendChild(span);
        }
        line.appendChild(chars);

        const caret = document.createElement('span');
        caret.className = 'tw-caret';
        caret.setAttribute('aria-hidden', 'true');
        line.appendChild(caret);

        line.classList.remove('is-done', 'is-typing', 'is-hinting');
      }
    }

    /** Park the caret at the right edge of the glyph that was just written. */
    function caretTo(line, count) {
      const caret = line.querySelector('.tw-caret');
      if (!caret) return;
      const chars = line.querySelectorAll('.tw-ch');
      const last = count > 0 ? chars[count - 1] : null;
      const x = last ? last.offsetLeft + last.offsetWidth : 0;
      caret.style.transform = `translateX(${x}px)`;
    }

    async function type() {
      stop();
      const mine = token;
      build();

      if (reduce) {
        for (const line of lines) {
          line.querySelectorAll('.tw-ch').forEach((c) => c.classList.add('is-in'));
          line.classList.add('is-done');
        }
        return;
      }

      await sleep(START_MS);
      if (mine !== token) return;

      for (let l = 0; l < lines.length; l += 1) {
        const line = lines[l];
        const chars = Array.from(line.querySelectorAll('.tw-ch'));

        if (l > 0) {
          await sleep(LINE_MS);
          if (mine !== token) return;
        }

        line.classList.add('is-typing');
        caretTo(line, 0);

        for (let i = 0; i < chars.length; i += 1) {
          const glyph = chars[i].textContent;
          chars[i].classList.add('is-in');
          caretTo(line, i + 1);
          if (mine !== token) return;
          await sleep(TYPE_MS + (PAUSE[glyph] || 0));
          if (mine !== token) return;
        }

        line.classList.remove('is-typing');
        line.classList.add('is-done');
      }

      const last = lines[lines.length - 1];
      last.classList.add('is-hinting');
      await sleep(HOLD_MS);
      if (mine !== token) return;
      last.classList.remove('is-hinting');
    }

    return {
      booted: false,

      arm() {
        this.booted = true;
        // On a cold cache Geist is still swapping in; typing against the
        // fallback face would park every caret at the wrong pixel.
        const ready = document.fonts ? document.fonts.ready : Promise.resolve();
        const guard = new Promise((resolve) => setTimeout(resolve, FONT_GUARD_MS));
        Promise.race([ready, guard]).then(() => {
          if (this.booted) type();
        });
      },

      restart() {
        if (this.booted) type();
      },
    };
  })();

  function setLang(lang) {
    if (lang !== 'tr') lang = 'en';

    english.forEach((html, el) => {
      const key = el.dataset.i18n;
      el.innerHTML = lang === 'tr' && TR[key] !== undefined ? TR[key] : html;
    });

    englishAria.forEach((label, el) => {
      const key = el.dataset.i18nAria;
      el.setAttribute(
        'aria-label',
        lang === 'tr' && TR[key] !== undefined ? TR[key] : label
      );
    });

    root.lang = lang;
    document
      .querySelectorAll('[data-lang-set]')
      .forEach((btn) =>
        btn.setAttribute('aria-pressed', String(btn.dataset.langSet === lang))
      );
    write(STORE_LANG, lang);

    // The copy just moved under the headline's feet — type the new one.
    headline.restart();
  }

  document.querySelectorAll('[data-lang-set]').forEach((btn) => {
    btn.addEventListener('click', () => setLang(btn.dataset.langSet));
  });

  /* ------------------------------------------------------------ scroll chrome --
     One rAF-throttled scroll pass drives the nav state, the progress bar, the
     reveal sweep, and the hero turn's start trigger. A plain geometry sweep
     rather than an IntersectionObserver, because an anchor jump can skip a
     whole run of sections: those must reveal too, not stay invisible until the
     reader happens to scroll back up. */

  const nav = document.getElementById('nav');
  const progress = document.getElementById('progress');
  const reveals = document.querySelectorAll('.reveal');
  const app = document.getElementById('app');

  const vh = () => window.innerHeight || document.documentElement.clientHeight;

  function onScroll() {
    const y = window.scrollY || 0;

    if (nav) nav.classList.toggle('is-stuck', y > 8);

    if (progress) {
      const max = document.documentElement.scrollHeight - vh();
      progress.style.transform = `scaleX(${max > 0 ? Math.min(1, y / max) : 0})`;
    }

    for (const el of reveals) {
      if (el.classList.contains('in')) continue;
      const r = el.getBoundingClientRect();
      // in view, or already scrolled past — either way it should be visible
      if (r.top < vh() * 0.9) el.classList.add('in');
    }

    // The hero turn only starts once, but it must also start if the reader
    // landed past it (deep link) rather than scrolling through.
    if (app && !started && app.getBoundingClientRect().top < vh()) startOnce();
  }

  let rafPending = false;
  const requestScrollPass = () => {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      onScroll();
    });
  };

  window.addEventListener('scroll', requestScrollPass, { passive: true });
  window.addEventListener('resize', requestScrollPass);
  window.addEventListener('hashchange', requestScrollPass);

  /* ---------------------------------------------------------------- drawer -- */

  const navToggle = document.getElementById('navToggle');
  const drawer = document.getElementById('drawer');

  function setDrawer(open) {
    if (!drawer || !navToggle) return;
    drawer.classList.toggle('is-open', open);
    navToggle.setAttribute('aria-expanded', String(open));
    const use = navToggle.querySelector('use');
    if (use) use.setAttribute('href', open ? '#i-x' : '#i-menu');
  }

  if (navToggle) {
    navToggle.addEventListener('click', () =>
      setDrawer(!drawer.classList.contains('is-open'))
    );
  }

  drawer?.querySelectorAll('a').forEach((a) =>
    a.addEventListener('click', () => setDrawer(false))
  );

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setDrawer(false);
  });

  /* ---------------------------------------------------------- the hero turn --
     Every beat is a CSS animation keyed off `.is-playing`; replaying is just a
     class off → reflow → class on. When it starts is decided by the scroll pass
     above, which also covers the deep-link case. */

  const composer = document.getElementById('composer');
  const replay = document.getElementById('replay');
  const TURN_MS = 4200;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let turnTimer = null;
  let started = false;

  function playTurn() {
    if (!app) return;
    app.classList.remove('is-playing');
    composer?.classList.add('is-running');
    void app.offsetWidth; // force reflow so the animations restart
    app.classList.add('is-playing');

    clearTimeout(turnTimer);

    if (reduceMotion) {
      composer?.classList.remove('is-running');
      return;
    }

    // The turn completes: the composer's thinking line stops shimmering.
    turnTimer = setTimeout(() => composer?.classList.remove('is-running'), TURN_MS);
  }

  function startOnce() {
    if (started) return;
    started = true;
    playTurn();
  }

  replay?.addEventListener('click', playTurn);

  /* ------------------------------------------------------- intent/raw diff -- */

  document.querySelectorAll('[data-view-set]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const frame = btn.closest('.frame');
      if (!frame) return;
      const view = btn.dataset.viewSet;
      frame.dataset.view = view;
      frame
        .querySelectorAll('[data-view-set]')
        .forEach((b) =>
          b.setAttribute('aria-pressed', String(b.dataset.viewSet === view))
        );
    });
  });

  /* ------------------------------------------------------------ copy buttons -- */

  document.querySelectorAll('.copy-btn').forEach((btn) => {
    const original = btn.innerHTML;

    btn.addEventListener('click', async () => {
      const text = btn.dataset.copy || '';
      let ok = false;

      try {
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch {
        // Clipboard API needs a secure context; fall back to a hidden textarea.
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          ok = document.execCommand('copy');
          document.body.removeChild(ta);
        } catch {
          ok = false;
        }
      }

      if (!ok) return;

      btn.classList.add('is-done');
      btn.innerHTML = '<svg aria-hidden="true"><use href="#i-check" /></svg>';
      setTimeout(() => {
        btn.classList.remove('is-done');
        btn.innerHTML = original;
      }, 1400);
    });
  });

  /* ------------------------------------------------------------------ boot -- */

  setTheme(read(STORE_THEME, 'graphite'));
  setLang(read(STORE_LANG, 'en'));

  // i18n is settled: the headline can start writing itself.
  headline.arm();

  const year = document.getElementById('year');
  if (year) year.textContent = String(new Date().getFullYear());

  onScroll();

  // Tell the head's progressive-enhancement guard that this script took over,
  // so it doesn't hand the page back to its no-JS baseline.
  root.classList.add('booted');
})();
