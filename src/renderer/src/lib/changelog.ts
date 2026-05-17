export interface ChangelogEntry {
  version: string;
  date: string;
  highlights: { kind: 'feat' | 'fix' | 'improve'; text: string }[];
}

/**
 * Hand-curated changelog. Used by both the "What's New" modal (post-update)
 * and the cold-start "update available" modal (pre-update).
 */
export const CHANGELOG: ChangelogEntry[] = [
  {
    version: '0.4.1',
    date: '2026-05-07',
    highlights: [
      { kind: 'improve', text: 'Auto-update endpoint vellumtweaks.com\'a taşındı: artık güncellemeler updates.vellumtweaks.com\'dan geliyor' }
    ]
  },
  {
    version: '0.4.0',
    date: '2026-05-07',
    highlights: [
      { kind: 'feat', text: 'Profiller sayfası: Oyun Modu / Verimlilik / Maks. Gizlilik / Hafif preset\'leri + kendi profilinizi kaydedin' },
      { kind: 'feat', text: 'Sistem ölçümleri: Dashboard\'da Ping/işlem sayısı/servis sayısı/boş bellek before-after delta' },
      { kind: 'feat', text: 'Yeni tweak\'ler: Recall AI off, Cloud Clipboard off, NVIDIA telemetry, Memory Compression toggle, Storage Sense off, Cloudflare DNS, IPv6 off' },
      { kind: 'improve', text: 'Build pipeline: deploy artık sadece güncel sürüm dosyalarını yüklüyor (~80 MB)' }
    ]
  },
  {
    version: '0.3.4',
    date: '2026-05-07',
    highlights: [
      { kind: 'fix', text: 'Test sürümü: cold-start modal kapatma → Ayarlar\'da bekleyen güncelleme kartı akışını canlı doğrulamak için' }
    ]
  },
  {
    version: '0.3.3',
    date: '2026-05-07',
    highlights: [
      { kind: 'feat', text: 'Ayarlar sayfasında bekleyen güncelleme kartı: cold-start modal kapatıldıktan sonra buradan tetiklenebilir' },
      { kind: 'feat', text: '"Detayları gör" butonu modal\'ı yeniden açar; "Şimdi indir" doğrudan tetikler' },
      { kind: 'improve', text: 'Update state Zustand store\'a taşındı: modal + Settings + toast aynı kaynaktan beslenir' },
      { kind: 'improve', text: 'Modal indirme sırasında otomatik kapanmaz (data integrity)' }
    ]
  },
  {
    version: '0.3.2',
    date: '2026-05-07',
    highlights: [
      { kind: 'fix', text: 'Sidebar: hover ve active state aynı bg kullanıyordu, hover\'da iç içe geçmiş görünüyordu — hover artık subtle mauve wash, active solid' },
      { kind: 'improve', text: 'Sidebar nav itemları arası 2px gap (önceden yapışıktı), grup arası 8px' }
    ]
  },
  {
    version: '0.3.1',
    date: '2026-05-07',
    highlights: [
      { kind: 'improve', text: 'Sidebar ve titlebar bg-chrome (daha koyu): içerik öne çıkıyor, chrome geri çekiliyor' },
      { kind: 'improve', text: 'Dashboard yeniden düzenlendi: hero box yerine clean text header, full-width chart' },
      { kind: 'improve', text: 'Quickstart 4-up yatay grid: ArrowUpRight ikonu, hover animasyonu' },
      { kind: 'improve', text: 'TweakCard level-up: 16px radius, top accent strip (active), inner highlight, 13px body' },
      { kind: 'improve', text: 'Settings: gruplu (Güncelleme / Bakım / Tehlikeli bölge), Row-based layout' },
      { kind: 'improve', text: 'Card primitive yenilendi: linear gradient bg, 24px padding, 15px başlık' }
    ]
  },
  {
    version: '0.3.0',
    date: '2026-05-07',
    highlights: [
      { kind: 'feat', text: '"Vellum Velvet" teması: dusky mauve + antika bronz altın, near-black zemin' },
      { kind: 'feat', text: 'Sidebar yeniden tasarlandı: 272 px, h-10 nav itemları, 14 px label, kullanıcı kartı altta' },
      { kind: 'improve', text: 'Body 13 px → 14 px, butonlar 32 px → 36 px (md), 40 px → 44 px (lg)' },
      { kind: 'improve', text: 'TweakCard padding 16 → 20 px, başlık 14 → 15 px, body 12 → 12.5 px' },
      { kind: 'improve', text: 'PageHeader 24 px → 28 px display font, daha geniş subtitle' },
      { kind: 'improve', text: 'Risk renkleri warm-desat: yeşil → kahve-yeşil, sarı → bronz, kırmızı → terracotta' }
    ]
  },
  {
    version: '0.2.3',
    date: '2026-05-07',
    highlights: [
      { kind: 'fix', text: 'Cold-start modal açıkken sağ alttaki toast da gösterilmiyor — tek bir bildirim kanalı' },
      { kind: 'improve', text: 'Backdrop blur 3px → 8px: arka plan daha yumuşak, modal daha öne çıkıyor' },
      { kind: 'improve', text: 'Modal entrance 320ms → 460ms, blur transition: 4px → 0 (daha bell-curve)' },
      { kind: 'improve', text: 'Toast\'lar glassy: backdrop blur + saturate, hairline daha sessiz' },
      { kind: 'improve', text: 'Sayfaya soft ambient glow (sol üst violet, sağ alt magenta), neon efektler dial-down' }
    ]
  },
  {
    version: '0.2.2',
    date: '2026-05-07',
    highlights: [
      { kind: 'improve', text: 'Canlı CPU/RAM grafiği artık akıcı: SVG path CSS transition ile yumuşak akıyor (750ms spring)' },
      { kind: 'improve', text: 'Sürüm notları zaman çizelgesi: tüm sürümler scrollable feed olarak görünüyor' },
      { kind: 'improve', text: 'Hero alanına çoklu-katman radial gradient + ince noktalı doku' },
      { kind: 'improve', text: 'Tweak kartlarına stagger entrance, sidebar nav\'a hover sweep' },
      { kind: 'fix', text: 'Deploy script artık sadece güncel sürümün dosyalarını yüklüyor (480 MB → 80 MB)' }
    ]
  },
  {
    version: '0.2.1',
    date: '2026-05-07',
    highlights: [
      { kind: 'feat', text: 'Cold-start güncelleme modalı: ilk açılışta yeni sürüm bulunduğunda butonlu modal' },
      { kind: 'improve', text: 'Auto-install on quit kapatıldı — uygulama eski sürümde başlar, kullanıcı onayıyla geçer' },
      { kind: 'improve', text: 'Toast sistemi yenilendi: Aurora hairline, gradient action button, smooth slide-in/out' },
      { kind: 'improve', text: 'Modal entrance animasyonu: scale + blur + spring easing' },
      { kind: 'improve', text: 'Tweak kartlarında hover lift + ambient glow' }
    ]
  },
  {
    version: '0.2.0',
    date: '2026-05-07',
    highlights: [
      { kind: 'feat', text: '"Vellum Aurora" tasarımı: magenta–mor accent, kart-tabanlı tweak\'ler' },
      { kind: 'feat', text: 'Canlı CPU/Bellek grafiği, gruplu sidebar, açılış splash\'i' },
      { kind: 'feat', text: 'Tweak listelerinde arama + filtre + sıralama' },
      { kind: 'improve', text: 'Sora başlık + Manrope gövde tipografisi' }
    ]
  },
  {
    version: '0.1.3',
    date: '2026-05-07',
    highlights: [
      { kind: 'improve', text: 'Real-time update detection: 10 sn polling + window focus check' }
    ]
  },
  {
    version: '0.1.2',
    date: '2026-05-07',
    highlights: [
      { kind: 'feat', text: 'Otomatik güncelleme: kullanıcıya sormadan indirmez, periyodik kontrol' }
    ]
  }
];

export function findEntry(version: string): ChangelogEntry | undefined {
  return CHANGELOG.find((c) => c.version === version);
}

export const KIND_LABELS = {
  feat: {
    label: 'Yeni',
    className:
      'bg-[rgba(255, 255, 255, 0.14)] text-accent-soft border-[rgba(255, 255, 255, 0.32)]'
  },
  fix: {
    label: 'Düzeltme',
    className:
      'bg-[rgba(110,166,113,0.12)] text-success border-[rgba(110,166,113,0.32)]'
  },
  improve: {
    label: 'İyileştirme',
    className:
      'bg-[rgba(255, 255, 255, 0.14)] text-gold-soft border-[rgba(255, 255, 255, 0.32)]'
  }
} as const;
