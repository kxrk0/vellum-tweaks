/**
 * SlashHelpOverlay — modal that lists every available slash command.
 *
 * Listens for the `vlm:slash-help` CustomEvent (dispatched by the /help
 * slash command). Renders a centred popover with the full command list
 * + a search input, arrow-key navigation, and Enter-to-run.
 *
 * Esc / click-outside / X button all close the overlay.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { t } from '@/i18n';
import type { SlashCommand } from '@/lib/slash-commands';

export function SlashHelpOverlay() {
  const [open, setOpen] = useState(false);
  const [commands, setCommands] = useState<SlashCommand[]>([]);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    setQuery('');
    setActiveIndex(0);
  }, []);

  useEffect(() => {
    function onHelp(e: Event): void {
      const detail = (e as CustomEvent<{ commands: SlashCommand[] }>).detail;
      if (!detail?.commands) return;
      const visible = detail.commands
        .filter((c) => c.visible !== false)
        .slice()
        .sort((a, b) => a.id.localeCompare(b.id));
      setCommands(visible);
      setQuery('');
      setActiveIndex(0);
      setOpen(true);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
    window.addEventListener('vlm:slash-help', onHelp);
    return () => window.removeEventListener('vlm:slash-help', onHelp);
  }, []);

  // Filtered list — match against id, label, description, alias.
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter((c) => {
      if (c.id.toLowerCase().includes(q)) return true;
      if (c.label.toLowerCase().includes(q)) return true;
      if (c.description?.toLowerCase().includes(q)) return true;
      if (c.aliases?.some((a) => a.toLowerCase().includes(q))) return true;
      return false;
    });
  }, [commands, query]);

  // Clamp activeIndex when filtered shrinks beneath it.
  useEffect(() => {
    if (activeIndex >= filtered.length) setActiveIndex(0);
  }, [filtered.length, activeIndex]);

  // Scroll active row into view.
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const row = list.querySelector<HTMLElement>('[data-active="true"]');
    row?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  const runCommand = useCallback(
    (cmd: SlashCommand) => {
      close();
      // Defer to next tick so the close transition starts before any
      // dispatched downstream event (e.g. /cost → open settings) re-renders
      // the modal stack — otherwise both can race for the same z-index.
      setTimeout(() => {
        void cmd.handler({
          rawArgs: '',
          closeDropdown: () => undefined,
          clearDraft: () => undefined,
        });
      }, 0);
    },
    [close],
  );

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(4px)' }}
      onClick={close}
      role="presentation"
    >
      <div
        className="vlm-surface-card flex max-h-[70vh] w-[520px] flex-col overflow-hidden shadow-[0_24px_60px_-12px_rgba(0,0,0,0.7)]"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="slash-help-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); close(); return; }
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIndex((i) => (filtered.length === 0 ? 0 : (i + 1) % filtered.length));
            return;
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIndex((i) => (filtered.length === 0 ? 0 : (i - 1 + filtered.length) % filtered.length));
            return;
          }
          if (e.key === 'Enter' && filtered.length > 0) {
            e.preventDefault();
            const cmd = filtered[activeIndex];
            if (cmd) runCommand(cmd);
          }
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border-faint px-4 py-2.5">
          <div className="flex items-baseline gap-2">
            <span
              id="slash-help-title"
              className="text-[13px] font-semibold text-text-primary"
            >
              {t('shortcuts.slashSection')}
            </span>
            <span className="vlm-mono-caps text-[9.5px] text-text-muted">
              {filtered.length} / {commands.length}
            </span>
          </div>
          <button
            type="button"
            onClick={close}
            className="vlm-focus-ring rounded p-1 text-text-tertiary transition-colors hover:bg-bg-elevated hover:text-text-primary"
            aria-label={t('common.close')}
          >
            <X size={13} />
          </button>
        </div>

        {/* Search input */}
        <div className="border-b border-border-faint bg-bg-elevated/40 px-3 py-1.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted" />
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('slashHelp.filterPlaceholder')}
              className="vlm-focus-ring h-7 w-full rounded border border-border-faint bg-bg-base pl-8 pr-3 text-[12px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-default"
            />
          </div>
        </div>

        {/* Command list */}
        <div ref={listRef} className="flex-1 overflow-y-auto py-1">
          {filtered.length === 0 ? (
            <div className="px-4 py-6 text-center text-[11.5px] text-text-muted">
              {t('palette.noMatch', { query })}
            </div>
          ) : (
            filtered.map((cmd, i) => (
              <button
                key={cmd.id}
                type="button"
                role="option"
                aria-selected={i === activeIndex}
                data-active={i === activeIndex}
                onMouseEnter={() => setActiveIndex(i)}
                onClick={() => runCommand(cmd)}
                className={cn(
                  'flex w-full flex-col gap-0.5 px-4 py-2 text-left transition-colors',
                  i === activeIndex && 'bg-bg-elevated',
                  'hover:bg-bg-elevated focus-visible:outline-none focus-visible:bg-bg-elevated',
                )}
              >
                <div className="flex items-center gap-2">
                  <code className="font-mono text-[12.5px] font-medium text-text-primary">
                    {cmd.label}
                  </code>
                  {cmd.args && cmd.args.length > 0 && (
                    <span className="font-mono text-[11px] text-text-muted">
                      {cmd.args
                        .map((a) => (a.required ? `<${a.name}>` : `[${a.name}]`))
                        .join(' ')}
                    </span>
                  )}
                  {cmd.aliases && cmd.aliases.length > 0 && (
                    <span className="font-mono text-[10px] text-text-muted">
                      / {cmd.aliases.join(', ')}
                    </span>
                  )}
                  {cmd.id.startsWith('skill.') && (
                    <span className="vlm-slash-skill-badge">skill</span>
                  )}
                </div>
                <span className="text-[11.5px] leading-snug text-text-tertiary">
                  {cmd.description}
                </span>
              </button>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center gap-3 border-t border-border-faint px-4 py-1.5 text-[10.5px] text-text-muted">
          <span>
            <kbd className="rounded border border-border-faint bg-bg-elevated px-1 py-px font-mono text-[10px]">↑↓</kbd> {t('quickfile.navigate')}
          </span>
          <span>
            <kbd className="rounded border border-border-faint bg-bg-elevated px-1 py-px font-mono text-[10px]">↩</kbd> {t('palette.run')}
          </span>
          <span>
            <kbd className="rounded border border-border-faint bg-bg-elevated px-1 py-px font-mono text-[10px]">Esc</kbd> {t('quickfile.close')}
          </span>
        </div>
      </div>
    </div>
  );
}
