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
import { useChat } from '../stores/chat';
import { useLayout } from '../stores/layout';
import { useEditor } from '../stores/editor';
import { useEditorSettings } from '../stores/editor-settings';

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
    description: 'Open a workspace folder in the editor',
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
    description: 'Reset the current conversation and start fresh',
    group: 'File',
    visible: true,
    run() {
      useChat.getState().resetChat();
      host.send({ type: 'reset-chat' });
    },
  });

  // ── View ──────────────────────────────────────────────────────────────────

  reg({
    id: 'view.toggleFileTree',
    label: 'Toggle File Tree',
    description: 'Show or hide the left-side file explorer',
    group: 'View',
    keybinding: { modifiers: ['cmd'], key: 'b' },
    visible: true,
    run() {
      useLayout.getState().toggleFileTree();
    },
  });

  reg({
    id: 'view.toggleTerminal',
    label: 'Toggle Terminal',
    description: 'Show or hide the integrated terminal pane',
    group: 'View',
    keybinding: { modifiers: ['cmd'], key: '`' },
    visible: true,
    run() {
      useLayout.getState().toggleTerminal();
    },
  });

  reg({
    id: 'view.toggleChat',
    label: 'Toggle Chat',
    description: 'Show or hide the AI chat sidebar',
    group: 'View',
    keybinding: { modifiers: ['cmd'], key: 'l' },
    visible: true,
    run() {
      useLayout.getState().toggleChat();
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

  // ── Editor ────────────────────────────────────────────────────────────────

  reg({
    id: 'editor.closeTab',
    label: 'Close Tab',
    description: 'Close the active tab in the focused editor pane',
    group: 'Editor',
    keybinding: { modifiers: ['cmd'], key: 'w' },
    visible: true,
    run() {
      const s = useEditor.getState();
      const pane = s.panes.find((p) => p.id === s.activePaneId) ?? s.panes[0];
      if (pane?.activeTabId) s.closeTab(pane.activeTabId);
    },
  });

  reg({
    id: 'editor.reopenClosedTab',
    label: 'Reopen Closed Tab',
    description: 'Reopen the last closed tab (Cmd+Shift+T)',
    group: 'Editor',
    keybinding: { modifiers: ['cmd', 'shift'], key: 't' },
    visible: true,
    run() {
      const s = useEditor.getState();
      const entry = s.popClosedTab();
      if (entry) s.openTab(entry);
    },
  });

  reg({
    id: 'editor.splitRight',
    label: 'Split Editor Right',
    description: 'Open a new editor pane to the right of the current one',
    group: 'Editor',
    keybinding: { modifiers: ['cmd'], key: '\\' },
    visible: true,
    run() {
      useEditor.getState().splitPane('right');
    },
  });

  // Tab 1–9: switch to Nth tab in the active pane
  for (let n = 1; n <= 9; n++) {
    const nth = n;
    reg({
      id: `editor.tab${nth}`,
      label: `Go to Tab ${nth}`,
      description: `Switch to tab ${nth} in the active editor pane`,
      group: 'Editor',
      visible: false,
      run() {
        const s = useEditor.getState();
        const pane = s.panes.find((p) => p.id === s.activePaneId) ?? s.panes[0];
        if (!pane) return;
        const tab = pane.tabs[nth - 1];
        if (tab) s.setActiveTab(tab.id);
      },
    });
  }

  // ── Editor ────────────────────────────────────────────────────────────────

  reg({
    id: 'editor.toggleStickyScroll',
    label: 'Toggle Sticky Scroll',
    description: 'Show or hide sticky scroll headers in the editor',
    group: 'Editor',
    visible: true,
    run() {
      const s = useEditorSettings.getState();
      s.setStickyScroll(!s.stickyScroll);
    },
  });

  reg({
    id: 'editor.toggleInlineBlame',
    label: 'Toggle Inline Git Blame',
    description: 'Show or hide the inline git blame annotation on the active line',
    group: 'Editor',
    visible: true,
    run() {
      const s = useEditorSettings.getState();
      s.setInlineBlame(!s.inlineBlame);
    },
  });

  reg({
    id: 'editor.toggleMinimap',
    label: 'Toggle Minimap',
    description: 'Show or hide the code minimap in the editor',
    group: 'Editor',
    visible: true,
    run() {
      const s = useEditorSettings.getState();
      s.setMinimap(!s.minimap);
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
