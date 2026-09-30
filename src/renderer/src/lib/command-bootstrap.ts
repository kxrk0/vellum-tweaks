/**
 * Built-in command registrations — Phase 7A.
 *
 * Called once from App.tsx useEffect on mount. Returns a cleanup function
 * that unregisters all commands (needed for HMR / dev double-mount).
 *
 * Dependencies are passed as a plain object so the module stays side-effect
 * free at import time — no store reads, no window calls at module level.
 */

import { openChangelog } from './changelog-link';
import { commandRegistry, type Command } from './commands';
import { t, type TranslationKey } from '@/i18n';
import { host } from './host';
import { useLayout } from '@/stores/layout';
import { useChat } from '../stores/chat';

export interface BootstrapDeps {
  /** Callback to open the settings modal — lives in App's local state. */
  openSettings: () => void;
  /** Callback to open the conversation graph overlay. */
  openConversationGraph?: () => void;
  /** Callback to open the recipe palette overlay. */
  openRecipePalette?: () => void;
}

/**
 * A command whose label and description are read in the reader's language on
 * every read. The commands are registered once, at boot, and a language
 * switch has to reach them: the palette searched and showed English in a
 * Turkish app (bench shot 2026-09-30). Getters on the stored object, not a
 * spread — spreading would read them once, here.
 */
function worded(label: TranslationKey, description: TranslationKey, cmd: Omit<Command, 'label' | 'description'>): Command {
  return Object.defineProperties(cmd, {
    label: { get: () => t(label), enumerable: true },
    description: { get: () => t(description), enumerable: true },
  }) as Command;
}

export function registerBuiltInCommands(deps: BootstrapDeps): () => void {
  const unregisters: Array<() => void> = [];

  function reg(cmd: Command) {
    unregisters.push(commandRegistry.register(cmd));
  }

  // ── File ──────────────────────────────────────────────────────────────────

  reg(worded('palette.cmd.openFolder', 'palette.cmdDesc.openFolder', {
    id: 'file.openFolder',
    group: 'File',
    keybinding: { modifiers: ['cmd'], key: 'o' },
    visible: true,
    run() {
      host.send({ type: 'open-folder' });
    },
  }));

  reg(worded('palette.cmd.newChat', 'palette.cmdDesc.newChat', {
    id: 'file.newChat',
    group: 'File',
    visible: true,
    keybinding: { modifiers: ['cmd'], key: 'n' },
    run() {
      useChat.getState().resetChat();
      host.send({ type: 'reset-chat' });
    },
  }));

  // ── View ──────────────────────────────────────────────────────────────────

  reg(worded('palette.cmd.toggleSidebar', 'palette.cmdDesc.toggleSidebar', {
    id: 'view.toggleSidebar',
    group: 'View',
    visible: true,
    keybinding: { modifiers: ['cmd'], key: 'b' },
    run() {
      const { sidebarOpen, setSidebarOpen } = useLayout.getState();
      setSidebarOpen(!sidebarOpen);
    },
  }));

  reg(worded('palette.cmd.toggleRail', 'palette.cmdDesc.toggleRail', {
    id: 'view.toggleRail',
    group: 'View',
    visible: true,
    keybinding: { modifiers: ['cmd', 'alt'], key: 'b' },
    run() {
      const { railOpen, setRailOpen } = useLayout.getState();
      setRailOpen(!railOpen);
    },
  }));

  reg(worded('palette.cmd.openSettings', 'palette.cmdDesc.openSettings', {
    id: 'view.openSettings',
    group: 'View',
    visible: true,
    run() {
      deps.openSettings();
    },
  }));

  // ── Agent ─────────────────────────────────────────────────────────────────

  reg(worded('palette.cmd.compactNow', 'palette.cmdDesc.compactNow', {
    id: 'agent.compactNow',
    group: 'Agent',
    visible: true,
    async run() {
      await window.api.context.compactNow({ reason: 'manual' });
    },
  }));

  reg(worded('palette.cmd.contextInspector', 'palette.cmdDesc.contextInspector', {
    id: 'agent.openContextInspector',
    group: 'Agent',
    keybinding: { modifiers: ['cmd'], key: 'i' },
    visible: true,
    run() {
      useChat.getState().toggleContextInspector();
    },
  }));

  reg(worded('palette.cmd.abort', 'palette.cmdDesc.abort', {
    id: 'agent.abort',
    group: 'Agent',
    visible: true,
    run() {
      host.send({ type: 'abort' });
    },
  }));

  reg(worded('palette.cmd.timeMachine', 'palette.cmdDesc.timeMachine', {
    id: 'view.openConversationGraph',
    group: 'View',
    keybinding: { modifiers: ['cmd', 'shift'], key: 'g' },
    visible: true,
    run() {
      deps.openConversationGraph?.();
    },
  }));

  // ── Recipes ────────────────────────────────────────────────────

  reg(worded('palette.cmd.recipes', 'palette.cmdDesc.recipes', {
    id: 'recipes.openPalette',
    group: 'Agent',
    keybinding: { modifiers: ['cmd', 'shift'], key: 'r' },
    visible: true,
    run() {
      deps.openRecipePalette?.();
    }
  }));

  // ── Help ──────────────────────────────────────────────────────────────────

  reg(worded('palette.cmd.shortcuts', 'palette.cmdDesc.shortcuts', {
    id: 'help.showShortcuts',
    group: 'Help',
    visible: true,
    run() {
      // Dispatch a custom event; KeyboardShortcutsModal listens in App.
      window.dispatchEvent(new CustomEvent('vellum:show-shortcuts'));
    },
  }));

  reg(worded('palette.cmd.whatsNew', 'palette.cmdDesc.whatsNew', {
    id: 'help.whatsNew',
    group: 'Help',
    visible: true,
    run() {
      openChangelog();
    },
  }));

  return () => {
    for (const unreg of unregisters) unreg();
  };
}
