# Oyun kartı tıklamasında boş ekran düzeltildi

Tek satır neden: `GameDetailModal` içindeki bir Zustand selector her render'da yeni bir `{}` literal'i döndürüyordu — React 18 bunu unstable snapshot olarak algılayıp infinite render loop'a girmesine sebep oluyordu (React minified error #185).

## Kritik düzeltme

Oyun kartına tıklayınca arayüz tamamen kaybolup boş bir ekran kalıyordu. Nedeni, oyun detayı modal'ı her render'da Zustand store'dan yeni bir referans alıyor, bu da React'in render limit guard'ını tetikliyordu. Selector primitive boolean'a indirildi — modal artık tek tıkta sorunsuz açılıyor.

## Küçük düzeltmeler

- `prefsByProfile` boş olduğunda True Stretch toggle'ı stabil değer kullanıyor
- Gerekli olduğu durumlarda ErrorBoundary toast'ları daha okunaklı hale getirildi
