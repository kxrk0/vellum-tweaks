import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { cn } from '@/lib/cn';
import { Popover } from './Popover';
import { t } from '@/i18n';
import { fuzzyFilter, loadSkillCommands, loadPluginCommands, type SlashCommand } from '@/lib/slash-commands';
import { slashCommands } from '@/lib/slash-commands';
import { getSlashHistory, recordSlashInvocation } from '@/lib/slash-history';

/** Keyboard nav API surfaced to ChatInput via navRef. */
export interface SlashDropdownNav {
  navigate(dir: 1 | -1): void;
  confirm(): void;
}

interface Props {
  open: boolean;
  query: string;
  anchorEl: HTMLElement | null;
  onSelect(command: SlashCommand): void;
  onOpenChange(open: boolean): void;
  /** Mutable ref that the parent uses to call navigate/confirm without
   *  re-render coupling. Populated while the dropdown is open. */
  navRef: MutableRefObject<SlashDropdownNav | null>;
}

/**
 * Slash command dropdown — mounts above the ChatInput textarea.
 *
 * Keyboard contract (focus stays in the textarea; ChatInput forwards
 * ArrowUp / ArrowDown / Enter to navRef.current while the dropdown is open):
 *   ArrowUp / ArrowDown — move highlight
 *   Enter               — select highlighted command
 *   Escape              — close (also handled by Popover)
 */
export function SlashDropdown({ open, query, anchorEl, onSelect, onOpenChange, navRef }: Props) {
  // Tick counter forces re-render when skill commands are (re)loaded so
  // the dropdown reflects added/removed skills without unmounting.
  const [skillTick, setSkillTick] = useState(0);
  const bumpSkillTick = useCallback(() => setSkillTick((n) => n + 1), []);

  // Load skill commands on mount; re-sync on any backend change.
  useEffect(() => {
    void loadSkillCommands().then(bumpSkillTick);
    if (typeof window === 'undefined' || !window.api?.skills) return;
    const unsub = window.api.skills.onChanged(() => {
      void loadSkillCommands().then(bumpSkillTick);
    });
    return unsub;
  }, [bumpSkillTick]);

  // Load plugin command contributions on mount; re-sync when the plugin
  // list changes (install / uninstall / enable / disable).
  useEffect(() => {
    void loadPluginCommands().then(bumpSkillTick);
    if (typeof window === 'undefined' || !window.api?.plugins) return;
    const unsub = window.api.plugins.onChanged(() => {
      void loadPluginCommands().then(bumpSkillTick);
    });
    return unsub;
  }, [bumpSkillTick]);

  // Fuzzy filter is O(N · Q) over ~110 commands per keystroke. Memoize so
  // tab-switches / parent re-renders don't recompute. Dep on skillTick so
  // skill/plugin command list changes invalidate the cache.
  //
  // History boost: when there's no query (or a very short one), promote
  // the user's last 8 invocations to the top in newest-first order. They
  // still appear in their fuzzy position when the user types — explicit
  // input beats inferred recency.
  const matches = useMemo(() => {
    const base = fuzzyFilter(query, slashCommands);
    if (query.trim().length > 1) return base;
    const history = getSlashHistory();
    if (history.length === 0) return base;
    const byId = new Map<string, SlashCommand>(base.map((c) => [c.id, c]));
    const recent: SlashCommand[] = [];
    for (const id of history) {
      const cmd = byId.get(id);
      if (cmd) {
        recent.push(cmd);
        byId.delete(id);
      }
    }
    if (recent.length === 0) return base;
    // Preserve the rest of the base order minus the ones we already used.
    const rest = base.filter((c) => byId.has(c.id));
    return [...recent, ...rest];
  }, [query, skillTick]);

  // Track which rows came from history so we can show the badge inline.
  const historyIds = useMemo(() => new Set(getSlashHistory()), [query, skillTick]);

  const [activeIndex, setActiveIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  // Clamp activeIndex when the filtered list shrinks beneath it (otherwise
  // ArrowUp/ArrowDown nav would land on a dead row until the next reset).
  useEffect(() => {
    if (activeIndex >= matches.length) setActiveIndex(0);
  }, [matches.length, activeIndex]);

  // Reset highlight whenever the filtered list changes.
  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  // Scroll highlighted row into view.
  useEffect(() => {
    if (!listRef.current) return;
    const active = listRef.current.querySelector<HTMLElement>('[data-active="true"]');
    active?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  // Latest matches+activeIndex are read at call time via refs so the navRef
  // setter only runs when open flips — no need to rewire on every render.
  const matchesRef = useRef(matches);
  const activeIndexRef = useRef(activeIndex);
  matchesRef.current = matches;
  activeIndexRef.current = activeIndex;

  useEffect(() => {
    if (!open) {
      navRef.current = null;
      return;
    }
    navRef.current = {
      navigate(dir) {
        setActiveIndex((i) => {
          const len = matchesRef.current.length;
          if (len === 0) return 0;
          const next = i + dir;
          if (next < 0) return len - 1;
          if (next >= len) return 0;
          return next;
        });
      },
      confirm() {
        const cmd = matchesRef.current[activeIndexRef.current];
        if (cmd) { recordSlashInvocation(cmd.id); onSelect(cmd); }
      }
    };
  }, [open, navRef, onSelect]);

  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      anchorEl={anchorEl}
      side="top"
      align="start"
      width={360}
      maxHeight={300}
    >
      {/* Build the ~110-row command list only while open. Popover keeps its
         children mounted regardless of `open`, so without this gate the full
         list JSX was reconstructed on every parent re-render (i.e. every
         keystroke in the composer) — measured at ~850ms of jsxDEV over a
         fast typing burst, the dominant composer-typing freeze. */}
      {open && (
      <div aria-label={t('shortcuts.slashSection')} className="vlm-slash-drop">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border-faint px-3 py-1.5">
          <span className="vlm-mono-caps text-[9.5px]">{t('shortcuts.slashSection')}</span>
          <span className="vlm-mono-caps text-[9.5px]">{matches.length}</span>
        </div>

        {/* Command list */}
        <div
          ref={listRef}
          role="listbox"
          aria-label={t('slash.availableAria')}
          className="flex-1 overflow-y-auto py-1"
        >
          {matches.length === 0 && (
            <div className="px-3 py-4 text-center text-[12px] text-text-tertiary">
              {t('slash.noMatch', { query })}
            </div>
          )}
          {matches.map((cmd, i) => (
            <button
              key={cmd.id}
              type="button"
              role="option"
              aria-selected={i === activeIndex}
              data-active={i === activeIndex}
              onMouseEnter={() => setActiveIndex(i)}
              onClick={() => { recordSlashInvocation(cmd.id); onSelect(cmd); }}
              className={cn(
                'vlm-slash-row relative flex w-full flex-col gap-0.5 px-3 py-2 text-left transition-colors',
                'hover:bg-bg-elevated focus:outline-none',
                i === activeIndex && 'is-active bg-bg-elevated'
              )}
            >
              {/* Active edge marker — same left-rail convention as mode-item */}
              {i === activeIndex && (
                <span
                  aria-hidden
                  className="absolute left-0 inset-y-[6px] w-[2px] rounded-r-full"
                  style={{
                    background: 'linear-gradient(180deg, #ffffff 0%, #d4d4d4 100%)',
                    boxShadow: '0 0 6px rgba(255,255,255,0.25)'
                  }}
                />
              )}
              <div className="flex items-center gap-2">
                <code
                  className={cn(
                    'font-mono text-[12.5px] font-medium',
                    i === activeIndex ? 'text-text-primary' : 'text-text-secondary'
                  )}
                >
                  {cmd.label}
                </code>
                {historyIds.has(cmd.id) && (!query.trim() || query.trim().length <= 1) && (
                  <span className="vlm-mono-caps text-[9px] !tracking-[0.08em] !text-text-muted">{t('slash.recent')}</span>
                )}
                {cmd.args && cmd.args.length > 0 && (
                  <span className="font-mono text-[11px] text-text-muted">
                    {cmd.args.map((a) => (a.required ? `<${a.name}>` : `[${a.name}]`)).join(' ')}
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
          ))}
        </div>
      </div>
      )}
    </Popover>
  );
}
