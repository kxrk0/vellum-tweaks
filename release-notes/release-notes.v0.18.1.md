# Boost watcher artık launcher chain'leri tanıyor

Riot Client → Valorant gibi iki kademeli launch akışlarında "Oyun process gözlemlenemedi" hatası tarihe karıştı. Boost watcher artık state machine olarak çalışıyor: launcher uptime'ı takip ediyor, oyun fiilen spawn olana kadar deadline'ı esnek tutuyor.

## Düzeltmeler

Boost & Play eskiden tek bir exe'yi (örn. `VALORANT-Win64-Shipping.exe`) izliyordu, 60 saniye içinde görünmezse tweak'leri geri alıyordu. Riot Client'tan oyun spawn olması için kullanıcının login + queue + agent select süresince beklemesi gerektiğinden bu deadline neredeyse her zaman dolmadan oyun başlamıyordu.

Yeni watcher per-source launcher exe listesi tanıyor:
- **Riot**: `RiotClientServices.exe`, `RiotClient.exe`, `RiotClientUx.exe`
- **Epic**: `EpicGamesLauncher.exe`, `EpicWebHelper.exe`
- **Steam/Manuel**: launcher takibi yok (Steam zaten bağımsız çalışır)

Her poll iterasyonunda hem oyun hem launcher exe'leri tek bir `tasklist` çağrısıyla kontrol ediliyor. Launcher canlıysa appear deadline 5 dakika ileri itiliyor — kullanıcının queue + agent select süreci asla timeout'a düşmüyor. Oyun bir kez spawn olunca watcher "exit'i bekle" moduna geçiyor; launcher kapansa bile devam ediyor.

## Güvenlik kapağı

Riot Client tipik olarak background daemon olarak hayatta kalır — bu da launcher up sayıldığı için deadline'ın sonsuza kadar uzaması anlamına gelirdi. 20 dakikalık hard ceiling eklendi: oyun bu süre içinde hiç spawn olmazsa tweak'ler net biçimde geri alınıyor ("Oyun 20 dk içinde açılmadı" mesajıyla).

## Küçük düzeltmeler

- İlk appearDeadline 60s'den 90s'ye çıkarıldı (yavaş soğuk launcher start'ları için pay)
- Polling cadence 6s'den 4s'ye düşürüldü, "oyun yeni kapandı" daha hızlı algılanıyor
- Polling artık her exe için ayrı PowerShell process'i değil, tek tasklist çağrısıyla N exe kontrol ediyor
- Hata mesajları artık gerçek başarısızlık nedenini söylüyor: "launcher kapandı ama oyun açılmadı" vs "process hiç görülmedi"
