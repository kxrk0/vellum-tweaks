/**
 * Built-in command registrations — Phase 7A.
 *
 * Called once from App.tsx useEffect on mount. Returns a cleanup function
 * that unregisters all commands (needed for HMR / dev double-mount).
 *
 * Dependencies are passed as a plain object so the module stays side-effect
 * free at import time — no store reads, no window calls at module level.
 */

import { commandRegistry, type Command } from './commands';
import { host } from './host';
import { useLayout } from '@/stores/layout';
import { useChat } from '../stores/chat';

export interface BootstrapDeps {
  /** Callback to open the settings modal — lives in App's local state. */
  openSettings: () => void;
  /** Callback to open the debate overlay — lives in App's local state. */
  openDebate?: () => void;
  /** Callback to open the conversation graph overlay. */
  openConversationGraph?: () => void;
  /** Callback to open the recipe palette overlay. */
  openRecipePalette?: () => void;
  /** Callback to open the codemod wizard overlay. */
  openCodemodWizard?: () => void;
}

export function registerBuiltInCommands(deps: BootstrapDeps): () => void {
  const unregisters: Array<() => void> = [];

  function reg(cmd: Command) {
    unregisters.push(commandRegistry.register(cmd));
  }

  // ── File ──────────────────────────────────────────────────────────────────

  reg({
    id: 'file.openFolder',
    label: 'Open Folder…',
    description: 'Open a workspace folder',
    group: 'File',
    keybinding: { modifiers: ['cmd'], key: 'o' },
    visible: true,
    run() {
      host.send({ type: 'open-folder' });
    },
  });

  reg({
    id: 'file.newChat',
    label: 'New Chat',
    description: 'Start a fresh conversation (a running one keeps going in the background)',
    group: 'File',
    visible: true,
    keybinding: { modifiers: ['cmd'], key: 'n' },
    run() {
      useChat.getState().resetChat();
      host.send({ type: 'reset-chat' });
    },
  });

  // ── View ──────────────────────────────────────────────────────────────────

  reg({
    id: 'view.toggleSidebar',
    label: 'Toggle Sidebar',
    description: 'Show or hide the left sidebar',
    group: 'View',
    visible: true,
    keybinding: { modifiers: ['cmd'], key: 'b' },
    run() {
      const { sidebarOpen, setSidebarOpen } = useLayout.getState();
      setSidebarOpen(!sidebarOpen);
    },
  });

  reg({
    id: 'view.toggleRail',
    label: 'Toggle Tool Rail',
    description: 'Show or hide the right tool rail (Changes / Browser / Terminal / Files)',
    group: 'View',
    visible: true,
    keybinding: { modifiers: ['cmd', 'alt'], key: 'b' },
    run() {
      const { railOpen, setRailOpen } = useLayout.getState();
      setRailOpen(!railOpen);
    },
  });

  reg({
    id: 'view.openSettings',
    label: 'Open Settings',
    description: 'Open the settings panel',
    group: 'View',
    visible: true,
    run() {
      deps.openSettings();
    },
  });

  // ── Agent ─────────────────────────────────────────────────────────────────

  reg({
    id: 'agent.compactNow',
    label: 'Compact Context',
    description: 'Summarise conversation history to free up context window',
    group: 'Agent',
    visible: true,
    async run() {
      await window.api.context.compactNow({ reason: 'manual' });
    },
  });

  reg({
    id: 'agent.openContextInspector',
    label: 'Open Context Inspector',
    description: 'Inspect what is currently in the model\'s context window',
    group: 'Agent',
    keybinding: { modifiers: ['cmd'], key: 'i' },
    visible: true,
    run() {
      useChat.getState().toggleContextInspector();
    },
  });

  reg({
    id: 'agent.abort',
    label: 'Abort Agent',
    description: 'Stop the currently running agent turn immediately',
    group: 'Agent',
    visible: true,
    run() {
      host.send({ type: 'abort' });
    },
  });

  reg({
    id: 'agent.openDebate',
    label: 'Open Debate Mode',
    description: 'Open the debate overlay to run a multi-participant model debate',
    group: 'Agent',
    keybinding: { modifiers: ['cmd', 'shift'], key: 'd' },
    visible: true,
    run() {
      deps.openDebate?.();
    },
  });

  reg({
    id: 'view.openConversationGraph',
    label: 'Open Time Machine',
    description: 'Visualise all chat sessions and navigate your conversation history',
    group: 'View',
    keybinding: { modifiers: ['cmd', 'shift'], key: 'g' },
    visible: true,
    run() {
      deps.openConversationGraph?.();
    },
  });

  // ── Recipes + Codemod ────────────────────────────────────────────────────

  reg({
    id: 'recipes.openPalette',
    label: 'Open Recipe Palette',
    description: 'Launch a named multi-step agent workflow',
    group: 'Agent',
    keybinding: { modifiers: ['cmd', 'shift'], key: 'r' },
    visible: true,
    run() {
      deps.openRecipePalette?.();
    }
  });

  reg({
    id: 'tools.codemodWizard',
    label: 'Open Codemod Wizard',
    description: 'Regex-based workspace transformation with live preview',
    group: 'Agent',
    visible: true,
    run() {
      deps.openCodemodWizard?.();
    }
  });

  // ── Help ──────────────────────────────────────────────────────────────────

  reg({
    id: 'help.showShortcuts',
    label: 'Show All Keyboard Shortcuts',
    description: 'Display a reference sheet of all registered keybindings',
    group: 'Help',
    visible: true,
    run() {
      // Dispatch a custom event; KeyboardShortcutsModal listens in App.
      window.dispatchEvent(new CustomEvent('vellum:show-shortcuts'));
    },
  });

  reg({
    id: 'help.whatsNew',
    label: "What's New",
    description: 'Show the release notes for the current version',
    group: 'Help',
    visible: true,
    run() {
      window.dispatchEvent(new CustomEvent('vellum:show-changelog'));
    },
  });

  return () => {
    for (const unreg of unregisters) unreg();
  };
}
