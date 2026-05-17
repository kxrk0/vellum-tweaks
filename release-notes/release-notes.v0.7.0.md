# Almanac — sayfa içerikleri baştan aşağı yeniden çizildi

Vellum'un içine **Almanac** denilen yeni bir editorial sistem oturdu. Her sayfa artık bir ciltli kitabın bölümü gibi açılıyor: numaralı kayıtlar (`№ 04`), sol kenarda sticky margin column'u, hairline ayraçlar, drop-cap detayları, ve sayfa başına özgün bir ritim. Sol sidebar ve titlebar dokunulmadı; içerik tarafının her bir santim'i yeniden düşünüldü.

## Margin column — her sayfanın sol kenarında

Yeni bir 88px sticky kolon: üstte chapter numarası ve label (`№ 03 · AĞ`), altında scroll ilerlemesini gösteren dikey hairline, en altta sayfa-spesifik marginalia (`12 ENTRY · 3 ACTIVE` gibi). Sayfayı bir kitap sayfası gibi konumlandırıyor.

## Yeni paylaşılan parçalar

- **IndexNumeral** — `№ 04` kalıbı, tabular figures ile pixel-perfect hizalı
- **ListingRow** — TweakCard grid'inin yerini alan editorial liste satırı
- **WeightBar** — Cleanup'ta tahmini kazanılacak alanın gradient bar'ı
- **FootnoteRail** — çoklu seçim aktifken aşağıdan slide-up gelen sticky context bar
- **NumberedStat** — Dashboard'un numaralı stat tile'ları
- **MarginRail** — yukarıda anlatılan sol kolon

## Sayfa-sayfa

### Dashboard — kapak spread'i

- 7/12 + 5/12 asimetrik hero satırı; başlığın ilk harfinde italic gradient drop-cap
- 4 numaralı stat tile (`№ 01 AKTİF TWEAK`, `№ 02 BELLEK`, `№ 03 SÜRE`, `№ 04 YETKİ`)
- 5/12 + 7/12 spread: solda "Bugün" özeti (durum dot'larıyla), sağda canlı CPU/RAM grafiği
- Quickstart slabları artık numaralı, hover'da indeks +%6 scale
- Recent log → mono caps timestamp + kayıt + glow status dot

### Network / Gaming / System — index entries

- TweakCard grid → ListingRow listesi
- Risk seviyelerine göre 3 ayrı bölüm: `№ I · GÜVENLİ`, `№ II · ORTA`, `№ III · İLERİ`. Her bölüm renkli hairline ile başlıyor
- Kayıtlar continuous numbering: `№ 01..XX` baştan sona

### Privacy — index entries + bloat checklist

- Telemetri & öneriler tab'ı yeni ListingRow formatına geçti
- Önyüklü uygulamalar tab'ı (BloatChecklist) korunmuş

### Cleanup — inventory ledger

- Her satır: `№ 01` | checkbox | name + path | WeightBar (~ 1.2 GB) | "ÇALIŞTIR" mono pill
- Çoklu seçim → aşağıdan FootnoteRail slide-up: "3 kalem seçildi · ~3.4 GB tahmini" + "Seçilenleri çalıştır" CTA

### Services — cast list

- Display name + glow status dot + RUNNING/STOPPED mono caps
- Mode değiştirme: 3-button "piano-key" segmented control. Aktif tuş gradient fill + inner highlight + dış glow
- Üstte search input + match count

### Startup — boarding manifest

- Scope'a göre 4 bölüm: `№ I · TASKSCHEDULER`, `№ II · HKCU · RUN`, `№ III · HKLM · RUN`, `№ IV · STARTUP FOLDER`
- Her satır: `№ 01` | switch | name + publisher | komut path
- Toolbar'da search ve match counter

### Profiles — reading list

- Yatay büyük kartlar: sol baş köşede dev `№ 01` (display 64px, italic gradient)
- Risk constellation: GÜVENLİ / ORTA / İLERİ için count'a göre boyutu büyüyen glowing dot'lar
- Sağda dikey action stack: "Uygula" gradient pill + "Sil" mono pill
- Built-in vs senin profilleriniz iki ayrı bölüm

### Settings — margin rail entegrasyonu

- Sol kenar marginalia ile geri kalanına bağlandı
- Üst yapı (HesapGroup + SettingsGroup'lar) korundu

## Yeni motion sistemi

- `vlm-spread-in` — sayfa içeriği soldan kayarak gelir (520ms, soft ease)
- `vlm-rule-grow` — hairline ayraçlar merkezden büyür
- `vlm-numeral-fade` — büyük rakamlar opacity + scale-pop ile girer
- `vlm-footnote-in` — sticky footnote rail aşağıdan slide-up
- `prefers-reduced-motion` saygılı: tüm entrance animasyonları kapatılır

## Tipografi yenilikleri

- `.vlm-numeral` — tabular figures ile mono caps numerali
- `.vlm-marginalia` — italic kenar notları
- `.vlm-dropcap` — hero başlıkların ilk harfine drop-cap (italic gradient)

## Küçük detaylar

- ListingRow hover'ında alt çizgi merkezden büyür, indeks numerali +%6 scale, gold glow yumuşar
- Aktif tweak'lerde sol kenarda 2px tall gradient indikator strip
- Status badge'leri tüm sayfalarda artık `● RUNNING` gibi glowing dot + mono caps
