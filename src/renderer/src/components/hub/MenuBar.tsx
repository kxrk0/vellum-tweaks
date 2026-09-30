import { useEffect, useRef, useState } from 'react';
import { openChangelog } from '@/lib/changelog-link';
import { useChat } from '@/stores/chat';
import { useChatSessions } from '@/stores/chat-sessions';
import { useTerminal } from '@/stores/terminal';
import { host } from '@/lib/host';
import { toast } from '@/lib/toast';
import { serializeTurnsToMarkdown } from '@/lib/slash-commands';
import { cn } from '@/lib/cn';
import { t, useT, type TranslationKey } from '@/i18n';

/**
 * MenuBar — a VS Code-style application menu (File / Edit / Selection / View /
 * Go / Run / Terminal / Help) that lives inside the frameless title bar.
 *
 * Structure and ergonomics are VS Code's (click a title to open, then hovering
 * a sibling switches menus; Esc / outside-click closes); the skin is Vellum's
 * — Geist titles, gilt-accented active state, a frosted graphite dropdown with
 * the app's popover elevation. Every item drives a real action (keyboard-
 * shortcut dispatch, a store call, or a window event) — no dead entries.
 *
 * Labels are keys, read in the reader's language like the rest of the window.
 */

type MenuAction = { labelKey: TranslationKey; shortcut?: string; run: () => void };
type MenuEntry = MenuAction | 'separator';
interface Menu {
  id: string;
  labelKey: TranslationKey;
  items: MenuEntry[];
}

/** Re-fire a global keyboard shortcut so the menu reuses the app's existing
 *  handlers instead of duplicating their logic. */
function dispatchKey(key: string, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean } = {}): void {
  window.dispatchEvent(
    new KeyboardEvent('keydown', {
      key,
      ctrlKey: mods.ctrl ?? false,
      shiftKey: mods.shift ?? false,
      altKey: mods.alt ?? false,
      bubbles: true,
    })
  );
}

function newChat(): void {
  useChat.getState().resetChat();
  useChatSessions.getState().setActiveChatId(null);
  host.send({ type: 'reset-chat' });
}

async function openFolder(): Promise<void> {
  const chosen = await window.api?.workspace?.openFolder();
  if (chosen) useChat.getState().setWorkspaceRoot(chosen);
}

function copyLastResponse(): void {
  const turns = useChat.getState().turns;
  for (let i = turns.length - 1; i >= 0; i--) {
    const tr = turns[i];
    if (tr && tr.kind === 'assistant') {
      const text = tr.turn.text.trim();
      if (!text) {
        toast.info('The last response has no text to copy.');
        return;
      }
      void window.api.clipboard.writeText(text).then(() => toast.info('Response copied.'));
      return;
    }
  }
  toast.info('No assistant response yet.');
}

function copyConversation(): void {
  const turns = useChat.getState().turns;
  if (turns.length === 0) {
    toast.info('Nothing to copy yet.');
    return;
  }
  void window.api.clipboard
    .writeText(serializeTurnsToMarkdown(turns))
    .then(() => toast.info('Conversation copied as Markdown.'));
}

function checkForUpdates(): void {
  void window.api?.updater?.check?.().then((s) => {
    const st = (s as { status?: string })?.status;
    toast.info(
      st === 'available' || st === 'downloaded' || st === 'downloading'
        ? 'Update available — use the Update button by the settings gear.'
        : 'You are up to date.'
    );
  });
}

const emit = (name: string): void => {
  window.dispatchEvent(new CustomEvent(name));
};
const toggleTerminal = (): void => useTerminal.getState().toggle();

const MENUS: Menu[] = [
  {
    id: 'file',
    labelKey: 'menu.file',
    items: [
      { labelKey: 'menu.newChat', shortcut: 'Ctrl+N', run: newChat },
      { labelKey: 'menu.openFolder', shortcut: 'Ctrl+O', run: () => void openFolder() },
      'separator',
      { labelKey: 'menu.settings', shortcut: 'Ctrl+,', run: () => dispatchKey(',', { ctrl: true }) },
      'separator',
      { labelKey: 'menu.exit', run: () => void window.api?.window?.close() },
    ],
  },
  {
    id: 'edit',
    labelKey: 'menu.edit',
    items: [
      { labelKey: 'menu.findInConversation', shortcut: 'Ctrl+Shift+F', run: () => dispatchKey('F', { ctrl: true, shift: true }) },
      'separator',
      { labelKey: 'menu.clearInput', run: () => useChat.getState().setDraft('') },
    ],
  },
  {
    id: 'selection',
    labelKey: 'menu.selection',
    items: [
      { labelKey: 'menu.copyLastResponse', run: copyLastResponse },
      { labelKey: 'menu.copyConversation', run: copyConversation },
    ],
  },
  {
    id: 'view',
    labelKey: 'menu.view',
    items: [
      { labelKey: 'menu.commandPalette', shortcut: 'Ctrl+Shift+P', run: () => dispatchKey('P', { ctrl: true, shift: true }) },
      { labelKey: 'menu.quickOpen', shortcut: 'Ctrl+P', run: () => dispatchKey('p', { ctrl: true }) },
      'separator',
      { labelKey: 'menu.toggleTerminal', shortcut: 'Ctrl+`', run: toggleTerminal },
      'separator',
      { labelKey: 'menu.shortcuts', shortcut: 'Ctrl+/', run: () => dispatchKey('/', { ctrl: true }) },
    ],
  },
  {
    id: 'go',
    labelKey: 'menu.go',
    items: [
      { labelKey: 'menu.switchWorkspace', shortcut: 'Ctrl+Shift+W', run: () => dispatchKey('W', { ctrl: true, shift: true }) },
      { labelKey: 'menu.searchConversations', shortcut: 'Ctrl+Shift+F', run: () => dispatchKey('F', { ctrl: true, shift: true }) },
    ],
  },
  {
    id: 'run',
    labelKey: 'menu.run',
    items: [
      { labelKey: 'menu.newTerminal', run: () => emit('vlm-terminal-new') },
      { labelKey: 'menu.toggleTerminal', shortcut: 'Ctrl+`', run: toggleTerminal },
      'separator',
      { labelKey: 'menu.clearTerminal', run: () => emit('vlm-terminal-clear-active') },
    ],
  },
  {
    id: 'terminal',
    labelKey: 'menu.terminal',
    items: [
      { labelKey: 'menu.newTerminal', run: () => emit('vlm-terminal-new') },
      { labelKey: 'menu.toggleTerminal', shortcut: 'Ctrl+`', run: toggleTerminal },
      'separator',
      { labelKey: 'menu.clearTerminal', run: () => emit('vlm-terminal-clear-active') },
      { labelKey: 'menu.askCommand', run: () => emit('vlm-terminal-ask') },
      { labelKey: 'menu.sendOutput', run: () => emit('vlm-terminal-send-to-chat') },
    ],
  },
  {
    id: 'help',
    labelKey: 'menu.help',
    items: [
      { labelKey: 'menu.whatsNew', run: () => openChangelog() },
      { labelKey: 'menu.shortcuts', shortcut: 'Ctrl+/', run: () => dispatchKey('/', { ctrl: true }) },
      'separator',
      { labelKey: 'menu.checkUpdates', run: checkForUpdates },
      'separator',
      {
        labelKey: 'menu.about',
        run: () => {
          const v = useChat.getState().version;
          toast.info(t('menu.aboutToast', { version: v ? ` v${v}` : '' }));
        },
      },
    ],
  },
];

/**
 * Eight menus, named. They were folded into a single `…` on 2026-09-02 as
 * "the last piece of IDE chrome in a chat-first window", and the user has
 * called that back (2026-09-13): File / Edit / Selection / View / Go / Run /
 * Terminal / Help are where a desktop app's commands live, and one anonymous
 * ellipsis made the reader open it to find out what was inside.
 *
 * Menubar behaviour, which is not the same as eight dropdowns: once ONE is
 * open, hovering another switches to it without a second click. That is the
 * whole reason a menubar is faster than a row of buttons.
 */
export function MenuBar() {
  const tt = useT();
  const [openId, setOpenId] = useState<string | null>(null);
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openId) return;
    const onDown = (e: MouseEvent): void => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) setOpenId(null);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpenId(null);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [openId]);

  return (
    <div ref={barRef} className="vlm-menubar app-region-no-drag">
      {MENUS.map((menu) => {
        const open = openId === menu.id;
        return (
          <div key={menu.id} className="vlm-menubar-item">
            <button
              type="button"
              className={cn('vlm-menubar-title', open && 'is-open')}
              aria-haspopup="menu"
              aria-expanded={open}
              onClick={() => setOpenId(open ? null : menu.id)}
              onMouseEnter={() => { if (openId) setOpenId(menu.id); }}
            >
              {tt(menu.labelKey)}
            </button>
            {open && (
              <div className="vlm-menubar-dropdown vlm-rise" role="menu">
                {menu.items.map((entry, i) =>
                  entry === 'separator' ? (
                    <div key={i} className="vlm-menubar-sep" role="separator" />
                  ) : (
                    <button
                      key={i}
                      type="button"
                      role="menuitem"
                      className="vlm-menubar-menuitem"
                      onClick={() => { setOpenId(null); entry.run(); }}
                    >
                      <span className="vlm-menubar-menuitem-label">{tt(entry.labelKey)}</span>
                      {entry.shortcut && (
                        <span className="vlm-menubar-menuitem-kbd">{entry.shortcut}</span>
                      )}
                    </button>
                  )
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
