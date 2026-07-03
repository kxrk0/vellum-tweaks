import type { TranslationKey } from './en';

/** Turkish. Typed against the English source of truth — a missing key here
 *  is a compile error. */
export const tr: Record<TranslationKey, string> = {
  'common.cancel': 'İptal',
  'common.close': 'Kapat',

  'terminal.title': 'Terminal',
  'terminal.exited': 'Terminal · kapandı',
  'terminal.open': 'Terminali aç (Ctrl+`)',
  'terminal.hide': 'Terminali gizle (Ctrl+`)',
  'terminal.newTab': 'Yeni terminal',
  'terminal.closeTab': 'Bu terminali kapat',
  'terminal.clear': 'Temizle',
  'terminal.restart': "Shell'i yeniden başlat",
  'terminal.resizeHandle': 'Boyutlandırmak için sürükle · çift tık boyut değiştirir',
  'terminal.sendToChat': "Son çıktıyı sohbete gönder",
  'terminal.empty': 'Terminal boş',
  'terminal.sentToChat': 'Terminal çıktısı sohbet taslağına eklendi',
  'terminal.copied': 'Panoya kopyalandı',
  'terminal.explainPrompt':
    'Bu terminal çıktısında ne olduğunu ve nasıl düzeltileceğini açıkla:',

  'chat.placeholder': "Vellum'a bir şey sor. Dosya için @, komutlar için /",
  'chat.placeholderBusy': 'Ajan çalışıyor — Enter mesajını sıraya alır',
  'chat.queuedCount': '{count} mesaj çalışan ajan için sırada',
  'chat.queuedCancel': 'iptal',
  'chat.queuedCancelTitle': 'Sıradaki mesajları sil',
  'chat.stop': 'Durdur (Esc)',
  'chat.queue': 'Mesajı sıraya al (Enter)',
  'chat.resumeBanner': 'Bu oturum görev ortasında kesilmiş.',
  'chat.resumeAction': 'Devam et',
  'chat.resumeDismiss': 'Kapat',
  'chat.resumePrompt':
    'Kaldığın yerden devam et — önceki çalışma bitmeden kesildi. Devam etmeden önce son işlemin sonucunu yeniden doğrula.',

  'settings.language': 'Dil',
  'settings.languageHint': 'Arayüz dili. Anında uygulanır.',
};
