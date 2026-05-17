# Vellum Tweaks

Windows 11 PC tweaks ve optimizasyon araç kiti. Electron + React + TypeScript.

> ⚠️ Bu uygulama yönetici izni ister ve registry / Windows servisleri üzerinde değişiklik yapar. Her tweak çalıştırılmadan önce ilgili registry anahtarları `.reg` olarak yedeklenir; servis durumları JSON olarak kaydedilir. Yine de `Settings → Tüm değişiklikleri geri al` her zaman bir tıklamada çalışır.

## Özellikler

- **Ağ + oyun**: Nagle off, NetworkThrottlingIndex, MMCSS Games profili, TCP autotuning/RSS/CTCP, mouse 1:1, HwSchMode, Ultimate Performance plan, Game Bar/DVR off, FSE off, DNS flush.
- **Sistem**: Görsel efekt en iyi performans, çekirdek park kapat (advanced), SysMain toggle, Delivery Optimization off, Search indexer limit.
- **Gizlilik**: Telemetry off, Ad ID off, activity history off, suggestions/ads off, Cortana web off, Edge background off, OneDrive autostart off, inbox bloat removal.
- **Servisler**: DiagTrack, dmwappushservice, WSearch, Xbox*, MapsBroker, RetailDemo, Fax, WMPNetworkSvc — Disabled / Manual / Automatic toggle, "öneriyi uygula" toplu butonu, JSON state backup.
- **Temizlik**: %TEMP%, Windows Temp, Prefetch, Windows Update cache, browser cache (Chrome/Edge/Firefox), recycle bin, DNS flush, standby trim — boyutları byte hassasiyetinde ölçer.
- **Başlangıç**: HKCU/HKLM Run, StartupApproved bayrağı, Task Scheduler logon trigger'ları.
- **Auto-update**: `electron-updater` generic provider — kendi VDS'iniz.

## Geliştirme

```powershell
npm install
npm run dev
```

- Pencere 1100×720 frameless, custom title bar.
- Yönetici olmadan çalışırsa banner çıkar; "Yönetici olarak yeniden başlat" UAC tetikler.
- Loglar: `%APPDATA%/vellum-tweaks/logs/main.log` (5 MB rolling × 5 archive).
- Yedekler: `%APPDATA%/vellum-tweaks/backups/`.
- Uygulanan tweak listesi: `%APPDATA%/vellum-tweaks/applied-tweaks.json`.

## Build

```powershell
npm run build:win
```

Çıktı: `release/Vellum Tweaks-Setup-{version}.exe`. Auto-update artifact'leri (`latest.yml`, `*.exe`, `*.exe.blockmap`) yan yana üretilir. NSIS one-click=false, perMachine=true, `requireAdministrator`.

## Auto-update sunucusu (kendi VDS)

`electron-builder.yml` içindeki `publish[0].url`'i kendi domain'inizle değiştirin (örn. `https://updates.vellum.app/`).

### Sunucu klasör yapısı

```
/var/www/updates/vellum-tweaks/
├── latest.yml
├── Vellum Tweaks-Setup-1.0.0.exe
└── Vellum Tweaks-Setup-1.0.0.exe.blockmap
```

### nginx config örneği

```nginx
server {
    listen 443 ssl http2;
    server_name updates.vellum.app;

    ssl_certificate     /etc/letsencrypt/live/updates.vellum.app/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/updates.vellum.app/privkey.pem;

    root /var/www/updates;
    autoindex off;

    location / {
        try_files $uri $uri/ =404;
        # latest.yml ve diğer text dosyaları için doğru content-type
        types {
            application/octet-stream  exe blockmap;
            text/yaml                 yml;
        }
        add_header Cache-Control "public, max-age=300";
    }
}
```

Let's Encrypt:

```bash
certbot --nginx -d updates.vellum.app
```

### Yeni sürüm yayınlama

1. `package.json` → `version` artır (semver: 0.1.0 → 0.1.1).
2. `npm run build:win` çalıştır.
3. `release/` altındaki üç dosyayı VDS'e atın:

```bash
scp "release/Vellum Tweaks-Setup-0.1.1.exe" \
    "release/Vellum Tweaks-Setup-0.1.1.exe.blockmap" \
    release/latest.yml \
    root@31.210.43.206:/var/www/updates/vellum-tweaks/
```

4. Mevcut kullanıcılar 5 sn sonra otomatik kontrolde yakalar; toast belirir; kabul ederse arka planda iner; "Yeniden başlat" ile yüklenir.

### Code signing

`requestedExecutionLevel: requireAdministrator` ile imzalanmamış paket SmartScreen uyarısı alır. Önerilen:

- **EV Code Signing Certificate** (Sectigo, DigiCert vb.): SmartScreen uyarısı yok, ~300 USD/yıl.
- **OV Code Signing Certificate**: SmartScreen "yeterli reputation" oluşana kadar uyarı verir, daha ucuz.

`electron-builder.yml`'a eklenecek (sertifika alındığında):

```yaml
win:
  certificateFile: build/cert.pfx
  # env-var reference — actual password is provided by CI / shell env,
  # never hard-coded or committed to the repo.
  certificatePassword: ${env.CERT_PASSWORD}
  signingHashAlgorithms: [sha256]
  signAndEditExecutable: true
```

## Mimari

- **Main**: `src/main/` — single instance lock, frameless window, electron-log rotating, all PowerShell calls go through `core/powershell.ts` (timeout + windowsHide).
- **Preload**: `src/preload/index.ts` — `contextBridge.exposeInMainWorld('api', …)`. `nodeIntegration: false`, `contextIsolation: true`.
- **Renderer**: React 18 + Tailwind + Radix primitives + Zustand + react-router (HashRouter).
- **Shared**: `src/shared/types.ts`, `src/shared/ipc-channels.ts` — typed IPC.
- **Tweaks**: `src/main/tweaks/<category>/*.ts`. `registryToggle()` helper ile tek-dosya, idempotent, apply/revert/check.

## Güvenlik kuralları

1. Renderer `child_process`, `fs`, `electron`'a doğrudan erişmez. Her şey IPC üzerinden.
2. CSP: `default-src 'self'; script-src 'self'`. Inline script yok.
3. Tüm PowerShell çağrıları `-NoProfile -NonInteractive -ExecutionPolicy Bypass`, default 30 sn timeout, hang olursa SIGTERM.
4. Tehlikeli tweak'ten önce registry export. "İleri" risk seviyesi UI'da kırmızı badge + bulk dialog'da risk dökümü.
5. Bulk işlem her zaman kullanıcı onayı ister.

## Lisans

UNLICENSED — şahsi kullanım.
