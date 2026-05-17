# True Stretch artık reg.exe ile çalışıyor

PowerShell'in `HKLM:\` registry provider'ı NVIDIA driver state path'ini "yok" gibi gösterip yanlış hata mesajına neden oluyordu. NVIDIA scaling modülü artık `reg.exe` ile çalışıyor — Windows'un kanonik registry CLI'ı, version-agnostic, PS provider tuhaflıklarından muaf.

## Düzeltmeler

True Stretch akışı artık `Test-Path` yerine `reg.exe query` ile path varlığını doğruluyor. Probe path tree'sini kademe kademe iniyor: `nvlddmkm` servisi → `\State` subkey'i → `\DisplaySettings` → per-monitor subkey'ler. Hangi seviyede koptuğu net biçimde raporlanır, kullanıcıya o seviyeye özel bir çözüm yolu gösterilir.

Apply ve restore yolları da `reg.exe add` ve `reg.exe delete` üzerinden çalışıyor. Eskiden DWORD okumalarında PowerShell `Set-ItemProperty` kuralları sıkılaştırılmış sürümlerde sessiz hata veriyordu — artık değer.

## Küçük düzeltmeler

- DWORD parse bug'ı: `parseInt('0x2', 16)` yanlışlıkla 0 dönüyordu (radix 16 explicit verildiğinde `0x` prefix yutulmuyor); artık `Number()` ile doğru parse ediliyor
- Probe artık her seviyenin durumunu electron-log'a yazıyor — gelecekte uzaktan teşhis için breadcrumb trail'i hazır
- Tüm reg.exe çağrıları `/reg:64` parametresiyle 64-bit registry view'ını zorluyor, WoW64 redirection edge case'lerini atlatıyor
