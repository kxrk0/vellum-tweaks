# Oyun kartı boş ekran sorununa kalıcı çözüm

Önceki iki teşhis (conditional unmount, animation fill-mode) yanlıştı. Asıl sorun: GameDetailModal render sırasında bir hata fırlatınca, `<App>` ağacında ErrorBoundary olmadığı için Suspense alt-ağacının komple çöküp kullanıcının charcoal grid'den başka bir şey görmemesiydi. Tüm bu sınıf hatalara karşı kalıcı olarak korunduk.

## Düzeltmeler

- **Render-phase hata yakalama**: Yeni `ErrorBoundary` componenti eklendi. App.tsx'teki tüm route'lar bunun içine alındı; Gaming.tsx'teki GameDetailModal kendi local boundary'sine sarıldı. Modal patlasa bile sayfa kalır, kullanıcıya toast ile gerçek hata mesajı görünür, modal data temizlenir.
- **GameDetailModal defensive paths**: `profile.tweakIds` undefined gelirse `??[]` ile, `profile.genre` boşsa fallback ile, `SOURCE_LABEL[game.source]` eşleşmezse raw source ile çalışır artık. Üç ayrı potansiyel throw site optional chaining ile güvenliğe alındı.

## Neden boş ekran oluyordu

React 18, render fonksiyonu içinde uncaught exception fırlarsa en yakın ErrorBoundary'ye kadar tüm ağacı unmount eder. Boundary yoksa root unmount edilir. App.tsx'teki Suspense fallback bile çalışmaz çünkü hata Suspense'ten sonra fırlar. Ağacın altında mount eden her şey siliniyor → kullanıcı sadece body'nin charcoal grid'ini görüyor. Modal'ın kendisinin görünmemesi de aynı nedenle, çünkü modal render edilmeden hata atılıp tüm tree unmount olunca portal da mount olmuyor.
