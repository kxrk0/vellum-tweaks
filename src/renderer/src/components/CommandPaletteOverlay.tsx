/**
 * CommandPaletteOverlay — Phase 7A.
 *
 * Center-mounted universal command launcher (cmdk-style).
 * Open: Ctrl+Shift+P / Cmd+Shift+P.
 * Navigate: ↑/↓. Run: Enter. Dismiss: Escape or backdrop click.
 */

import { useEffect, useRef, useState, useCallback } from 'react';
import { commandRegistry, formatKeybinding, type Command, type CommandGroup } from '@/lib/commands';
import { t } from '@/i18n';

// ── Types ────────────────────────────────────────────────────────────────────

interface Props {
  open: boolean;
  onClose: () => void;
}

// ── Constants ────────────────────────────────────────────────────────────────

const GROUP_ORDER: CommandGroup[] = ['File', 'View', 'Agent', 'Settings', 'Layout', 'Help'];

// ── Helpers ──────────────────────────────────────────────────────────────────

function groupCommands(commands: Command[]): Array<{ group: CommandGroup; items: Command[] }> {
  const map = new Map<CommandGroup, Command[]>();
  for (const cmd of commands) {
    const list = map.get(cmd.group) ?? [];
    list.push(cmd);
    map.set(cmd.group, list);
  }
  return GROUP_ORDER.filter((g) => map.has(g)).map((g) => ({
    group: g,
    items: map.get(g)!,
  }));
}

/** Flatten grouped commands into a single indexed list for keyboard nav. */
function flattenGroups(groups: Array<{ group: CommandGroup; items: Command[] }>): Command[] {
  return groups.flatMap((g) => g.items);
}

// ── Component ────────────────────────────────────────────────────────────────

export function CommandPaletteOverlay({ open, onClose }: Props) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [, forceUpdate] = useState(0);

  // Re-render when registry changes (commands registered post-open).
  // The palette searches the live registry on each render.
  const results = commandRegistry.search(query);
  const groups = groupCommands(results);
  const flat = flattenGroups(groups);

  // Auto-focus input on open; reset state on close.
  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      // Tick to ensure the element is mounted before focus.
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  // Reset highlight when results change.
  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  // Scroll active row into view.
  useEffect(() => {
    if (!listRef.current) return;
    const active = listRef.current.querySelector<HTMLElement>('[data-active="true"]');
    active?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  // Force re-render on every open so newly registered commands appear.
  useEffect(() => {
    if (open) forceUpdate((n) => n + 1);
  }, [open]);

  const runCommand = useCallback(
    (cmd: Command) => {
      onClose();
      commandRegistry.recordRecent(cmd.id);
      void cmd.run();
    },
    [onClose]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault();
          setActiveIndex((i) => (i + 1) % Math.max(1, flat.length));
          break;
        case 'ArrowUp':
          e.preventDefault();
          setActiveIndex((i) => (i - 1 + Math.max(1, flat.length)) % Math.max(1, flat.length));
          break;
        case 'Enter': {
          e.preventDefault();
          const cmd = flat[activeIndex];
          if (cmd) runCommand(cmd);
          break;
        }
        case 'Escape':
          e.preventDefault();
          onClose();
          break;
      }
    },
    [flat, activeIndex, runCommand, onClose]
  );

  if (!open) return null;

  return (
    <div
      className="vlm-cmdk-overlay"
      onMouseDown={(e) => {
        // Close only on direct backdrop click, not on card children.
        if (e.target === e.currentTarget) onClose();
      }}
      aria-modal="true"
      role="dialog"
      aria-label={t('kbd.palette')}
    >
      <div className="vlm-cmdk-card vlm-surface-card">
        {/* Input */}
        <div className="vlm-cmdk-input-wrap">
          <svg
            aria-hidden
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            className="vlm-cmdk-search-icon"
          >
            <circle cx="6.5" cy="6.5" r="4.5" stroke="currentColor" strokeWidth="1.4" />
            <path d="M10.5 10.5L13.5 13.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
          <input
            ref={inputRef}
            type="text"
            className="vlm-cmdk-input"
            placeholder={t('palette.placeholder')}
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={handleKeyDown}
            aria-autocomplete="list"
            aria-haspopup="listbox"
            autoComplete="off"
            spellCheck={false}
          />
          {query && (
            <button
              type="button"
              className="vlm-cmdk-clear-btn"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              aria-label={t('palette.clearAria')}
            >
              ×
            </button>
          )}
        </div>

        {/* Results */}
        <div
          ref={listRef}
          role="listbox"
          aria-label={t('palette.commandsAria')}
          className="vlm-cmdk-list"
        >
          {flat.length === 0 && (
            <div className="vlm-cmdk-empty">
              <span className="vlm-mono-caps text-[10px]">{t('palette.noMatch', { query })}</span>
            </div>
          )}

          {groups.map(({ group, items }) => {
            // Compute flat index offset for this group to correctly track active.
            const groupStartIndex = flat.indexOf(items[0]!);
            return (
              <div key={group} role="group" aria-label={group}>
                <div className="vlm-cmdk-group-header">{group}</div>
                {items.map((cmd, localIdx) => {
                  const flatIdx = groupStartIndex + localIdx;
                  const isActive = flatIdx === activeIndex;
                  return (
                    <button
                      key={cmd.id}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      data-active={isActive}
                      onMouseEnter={() => setActiveIndex(flatIdx)}
                      onClick={() => runCommand(cmd)}
                      className={`vlm-cmdk-row${isActive ? ' is-active' : ''}`}
                    >
                      {isActive && (
                        <span
                          aria-hidden
                          className="vlm-cmdk-row-edge"
                        />
                      )}
                      <div className="vlm-cmdk-row-main">
                        <span className="vlm-cmdk-row-label">{cmd.label}</span>
                        {cmd.keybinding && (
                          <span className="vlm-cmdk-kb" aria-label={t('palette.shortcutAria', { keys: formatKeybinding(cmd.keybinding) })}>
                            {formatKeybinding(cmd.keybinding)}
                          </span>
                        )}
                      </div>
                      {cmd.description && (
                        <span className="vlm-cmdk-row-desc">{cmd.description}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="vlm-cmdk-footer">
          <span className="vlm-cmdk-footer-hint">
            <span className="vlm-cmdk-kb">↑↓</span>
            <span>{t('quickfile.navigate')}</span>
          </span>
          <span className="vlm-cmdk-footer-sep" aria-hidden>·</span>
          <span className="vlm-cmdk-footer-hint">
            <span className="vlm-cmdk-kb">↩</span>
            <span>{t('palette.run')}</span>
          </span>
          <span className="vlm-cmdk-footer-sep" aria-hidden>·</span>
          <span className="vlm-cmdk-footer-hint">
            <span className="vlm-cmdk-kb">esc</span>
            <span>{t('quickfile.close')}</span>
          </span>
        </div>
      </div>
    </div>
  );
}
