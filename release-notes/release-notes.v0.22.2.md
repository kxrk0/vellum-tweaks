# v0.22.2 — Ses fidelity'sini bozan iki tweak kaldırıldı

Ses önemli. Bass boost, virtual surround, loudness equalization, Netflix HD audio gibi şeyleri 5-15ms latency için feda etmek mantıklı bir trade-off değil. v0.20.0'da bu yola çıkmıştık, geri çekiyoruz.

## Kaldırılan tweak'ler

- **`hardware.audio-disable-enhancements`** ("Tüm enhancement'lar kapalı") — Bass boost, virtual surround, loudness EQ tüm cihazlarda kapatılıyordu. Ses fidelity'sini ciddi düşürüyor.
- **`hardware.audio-disable-protected-dg`** ("DRM korumalı pipeline kapalı") — Protected Audio DG kapatılınca Netflix/Spotify HD audio düşük kalitede çalıyordu. ~1-3ms için kabul edilemez bir trade.

## Kalan ses tweak'i

- **`hardware.audio-comm-no-duck`** ("Çağrı sırasında ses kısma off") — Bu kalsın, çünkü ses kalitesine HİÇ dokunmuyor. Sadece Discord/Teams aktifken Windows'un oyun sesini %80 düşürmesini engelliyor (ducking davranışı). Pozisyonel ses bütünlüğü için kritik, fidelity'ye etkisi yok.

## Etki

- Hardware sayfası → Ses subtab'ı: 3 → 1 tweak
- Web `/tweaks` katalogu güncellendi: tweak count 76 → 74 (catalog'dan tek kaynak okuyor)
- Daha önce bu iki tweak'i uyguladıysan: registry değerleri yerinde kalır ama UI'den artık kontrol edilemez. Manuel revert için: HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Render\* altındaki `{1864a4f8-...},3` değerlerini sil + AudioSrv restart, ve HKLM\SYSTEM\CurrentControlSet\Services\AudioEndpointBuilder\Parameters\DisableProtectedAudioDG değerini sil.
