/**
 * ShortcutOverlay — keyboard shortcut + slash-command cheatsheet.
 *
 * Toggled via Ctrl+/ (or Cmd+/ on Mac), or via the `vellum:show-shortcuts`
 * CustomEvent dispatched by the `help.showShortcuts` command palette entry.
 *
 * Closes on: Esc, X button, backdrop click.
 * Bails on Ctrl+/ when the active element is a text input / textarea /
 * contentEditable so Monaco's comment-toggle shortcut is undisturbed.
 *
 * Renders via React portal to document.body so it sits above every surface.
 */

import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { commandRegistry, formatKeybinding } from '@/lib/commands';
import { slashCommands } from '@/lib/slash-commands';

// ── Keyboard shortcut catalogue ───────────────────────────────────────────────
//
// Section 1 pulls directly from the live commandRegistry at render time
// (same source of truth used by the command palette). Section 2 adds
// chat-input and app-level shortcuts that are wired imperatively and never
// registered as Commands.

interface StaticBinding {
  /** Description shown on the left. */
  description: string;
  /** Each string is one key token (rendered as <kbd>). */
  keys: string[];
}

const STATIC_BINDINGS: StaticBinding[] = [
  // Chat input
  { description: 'Send message', keys: ['Enter'] },
  { description: 'New line in message', keys: ['Shift', 'Enter'] },
  // App-level global
  { description: 'This overlay (shortcuts + commands)', keys: ['Ctrl', '/'] },
  { description: 'Command palette', keys: ['Ctrl', 'Shift', 'P'] },
  { description: 'Quick file picker', keys: ['Ctrl', 'P'] },
  { description: 'Workspace switcher', keys: ['Ctrl', 'Shift', 'W'] },
  { description: 'Star last assistant response', keys: ['Ctrl', 'Shift', 'S'] },
  { description: 'Star a specific assistant message (hover, then click)', keys: ['Star icon'] },
  { description: 'Settings', keys: ['Ctrl', ','] },
  { description: 'Open Time Machine', keys: ['Ctrl', 'Shift', 'G'] },
  { description: 'Debate overlay', keys: ['Ctrl', 'Shift', 'D'] },
  { description: 'Recipe palette', keys: ['Ctrl', 'Shift', 'R'] },
  // Rollback
  { description: 'Quick rollback (double-press outside input)', keys: ['Esc', 'Esc'] },
  // Chat-input dropdowns
  { description: 'Close slash / mention dropdown', keys: ['Esc'] },
  { description: 'Navigate dropdown', keys: ['↑', '↓'] },
  // Timeline nav
  { description: 'Navigate between turns', keys: ['j', 'k'] },
  // ask_followup_question shortcuts
  { description: 'Send suggestion N (1-9) when the agent asks a question', keys: ['1', '–', '9'] },
  { description: 'Edit suggestion N before sending', keys: ['Shift', '1', '–', '9'] },
];

// ── Component ────────────────────────────────────────────────────────────────

export function ShortcutOverlay() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const close = useCallback(() => {
    setOpen(false);
    setQuery('');
  }, []);

  // Toggle via Ctrl+/ (bail inside text inputs so Monaco comment-toggle works).
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if ((e.ctrlKey || e.metaKey) && e.key === '/') {
        const active = document.activeElement;
        const isTextInput =
          active instanceof HTMLInputElement ||
          active instanceof HTMLTextAreaElement ||
          (active instanceof HTMLElement && active.isContentEditable);
        if (isTextInput) return;
        e.preventDefault();
        setOpen((o) => !o);
        return;
      }
      if (e.key === 'Escape' && open) {
        e.preventDefault();
        close();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, close]);

  // Also open when the command-palette's "Show All Keyboard Shortcuts" fires.
  useEffect(() => {
    function onShowShortcuts(): void {
      setOpen(true);
    }
    window.addEventListener('vellum:show-shortcuts', onShowShortcuts);
    return () => window.removeEventListener('vellum:show-shortcuts', onShowShortcuts);
  }, []);

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const matches = (hay: string): boolean => !q || hay.toLowerCase().includes(q);

  // Pull visible commands that have a keybinding from the live registry.
  const registryBindings = commandRegistry
    .list()
    .filter(
      (cmd) =>
        cmd.visible !== false &&
        cmd.keybinding !== undefined &&
        matches(cmd.label)
    );

  // Visible slash commands (static + skill), filtered by id + description.
  const visibleSlashCommands = slashCommands.filter(
    (c) => c.visible !== false && (matches(c.id) || matches(c.description) || matches((c.aliases ?? []).join(' ')))
  );

  const filteredStatic = STATIC_BINDINGS.filter((b) => matches(b.description) || matches(b.keys.join(' ')));

  return createPortal(
    <div
      className="vlm-shortcut-overlay-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      aria-modal="true"
      role="dialog"
      aria-label="Keyboard shortcuts and slash commands"
    >
      <div className="vlm-shortcut-overlay-panel">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border-faint px-5 py-3">
          <div className="flex items-baseline gap-2.5">
            <span className="text-[13px] font-semibold text-text-primary">
              Shortcuts &amp; Commands
            </span>
            <span className="vlm-mono-caps text-[9px] text-text-muted">
              Ctrl+/
            </span>
          </div>
          <button
            type="button"
            onClick={close}
            className="vlm-shortcut-overlay-close"
            aria-label="Close shortcut reference"
          >
            <X size={13} />
          </button>
        </div>

        {/* Filter input */}
        <div
          className="border-b px-5 py-2"
          style={{ borderColor: 'var(--border-faint)' }}
        >
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter shortcuts, slash commands, descriptions…"
            className="w-full bg-transparent text-[12px] outline-none placeholder:text-[var(--text-muted)]"
            style={{ color: 'var(--text-primary)' }}
            autoFocus
          />
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto py-2">

          {/* ── Section 1: Global app shortcuts (static list) ──────────── */}
          {filteredStatic.length > 0 && <div className="vlm-shortcut-overlay-section">
            <div className="vlm-shortcut-overlay-section-title">
              App Shortcuts
            </div>
            {filteredStatic.map((binding) => (
              <div
                key={binding.keys.join('+')}
                className="vlm-shortcut-overlay-row"
              >
                <span className="text-[12px] text-text-secondary leading-none">
                  {binding.description}
                </span>
                <span className="vlm-shortcut-overlay-keys">
                  {binding.keys.map((k) => (
                    <kbd key={k} className="vlm-shortcut-overlay-kbd">
                      {k}
                    </kbd>
                  ))}
                </span>
              </div>
            ))}
          </div>}

          {/* ── Section 2: Command registry bindings ───────────────────── */}
          {registryBindings.length > 0 && (
            <div className="vlm-shortcut-overlay-section">
              <div className="vlm-shortcut-overlay-section-title">
                Command Keybindings
              </div>
              {registryBindings.map((cmd) => (
                <div key={cmd.id} className="vlm-shortcut-overlay-row">
                  <span className="text-[12px] text-text-secondary leading-none">
                    {cmd.label}
                  </span>
                  <span className="vlm-shortcut-overlay-keys">
                    {/* formatKeybinding renders e.g. "Ctrl+Shift+P" — split on + for individual tokens */}
                    {formatKeybinding(cmd.keybinding!)
                      .split(/([+⌘⇧⌥])/)
                      .filter((part) => part && part !== '+')
                      .map((part, i) => (
                        <kbd key={i} className="vlm-shortcut-overlay-kbd">
                          {part}
                        </kbd>
                      ))}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* ── Section 3: Slash commands ───────────────────────────────── */}
          <div className="vlm-shortcut-overlay-section">
            <div className="vlm-shortcut-overlay-section-title">
              Slash Commands
            </div>
            {visibleSlashCommands.map((cmd) => (
              <div key={cmd.id} className="vlm-shortcut-overlay-row">
                <div className="flex min-w-0 flex-col gap-[3px]">
                  <div className="flex items-center gap-2">
                    <code className="font-mono text-[12px] font-medium text-text-primary shrink-0">
                      {cmd.label}
                    </code>
                    {cmd.args && cmd.args.length > 0 && (
                      <span className="font-mono text-[10.5px] text-text-muted truncate">
                        {cmd.args
                          .map((a) => (a.required ? `<${a.name}>` : `[${a.name}]`))
                          .join(' ')}
                      </span>
                    )}
                    {cmd.id.startsWith('skill.') && (
                      <span className="vlm-slash-skill-badge shrink-0">skill</span>
                    )}
                  </div>
                  <span className="text-[11px] text-text-tertiary leading-snug truncate">
                    {cmd.description}
                  </span>
                </div>
                {/* no keys column for slash commands — label is the trigger */}
                <span className="vlm-shortcut-overlay-keys shrink-0">
                  <kbd className="vlm-shortcut-overlay-kbd">/</kbd>
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Footer */}
        <div className="border-t border-border-faint px-5 py-2 flex items-center gap-3 text-[10.5px] text-text-muted">
          <span>
            <kbd className="vlm-shortcut-overlay-kbd">Esc</kbd>
            &nbsp;close
          </span>
          <span aria-hidden className="text-border-faint select-none">·</span>
          <span>
            <kbd className="vlm-shortcut-overlay-kbd">Ctrl</kbd>
            <kbd className="vlm-shortcut-overlay-kbd">/</kbd>
            &nbsp;toggle
          </span>
        </div>
      </div>
    </div>,
    document.body
  );
}
