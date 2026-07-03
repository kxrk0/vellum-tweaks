/**
 * English dictionary — the SOURCE OF TRUTH for every UI string.
 *
 * Rules:
 *  - Add new keys here first; every other locale file is typed against this
 *    object, so a missing translation is a compile error, not a runtime blank.
 *  - Keys are dot-namespaced by surface (terminal.*, chat.*, settings.*).
 *  - Interpolation slots use {name} — see t() in ./index.ts.
 */
export const en = {
  'common.cancel': 'Cancel',
  'common.close': 'Close',

  'terminal.title': 'Terminal',
  'terminal.exited': 'Terminal · exited',
  'terminal.open': 'Open terminal (Ctrl+`)',
  'terminal.hide': 'Hide terminal (Ctrl+`)',
  'terminal.newTab': 'New terminal',
  'terminal.closeTab': 'Close this terminal',
  'terminal.clear': 'Clear',
  'terminal.restart': 'Restart shell',
  'terminal.resizeHandle': 'Drag to resize · double-click to cycle size',
  'terminal.sendToChat': 'Send recent output to chat',
  'terminal.empty': 'Terminal is empty',
  'terminal.sentToChat': 'Terminal output added to the chat draft',
  'terminal.copied': 'Copied to clipboard',
  'terminal.explainPrompt':
    'Explain what happened in this terminal output and how to fix it:',

  'chat.placeholder': 'Ask Vellum anything. @ to mention files, / for workflows',
  'chat.placeholderBusy': 'Agent is working — Enter queues your message',
  'chat.queuedCount': '{count} queued for the running agent',
  'chat.queuedCancel': 'cancel',
  'chat.queuedCancelTitle': 'Drop queued messages',
  'chat.stop': 'Stop (Esc)',
  'chat.queue': 'Queue message (Enter)',
  'chat.resumeBanner': 'This session was interrupted mid-task.',
  'chat.resumeAction': 'Resume',
  'chat.resumeDismiss': 'Dismiss',
  'chat.resumePrompt':
    'Continue where you left off — the previous run was interrupted before it finished. Re-check the last action\'s result before proceeding.',

  'settings.language': 'Language',
  'settings.languageHint': 'UI language. Applies immediately.',
} as const;

export type TranslationKey = keyof typeof en;
