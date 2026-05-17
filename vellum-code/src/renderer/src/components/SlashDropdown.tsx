import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { cn } from '@/lib/cn';
import { Popover } from './Popover';
import { fuzzyFilter, loadSkillCommands, loadPluginCommands, type SlashCommand } from '@/lib/slash-commands';
import { slashCommands } from '@/lib/slash-commands';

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

  // skillTick read here so eslint doesn't complain about unused var.
  void skillTick;

  const matches = fuzzyFilter(query, slashCommands);
  const [activeIndex, setActiveIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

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

  // Keep navRef in sync with fresh closures on every render.
  useEffect(() => {
    if (!open) {
      navRef.current = null;
      return;
    }
    navRef.current = {
      navigate(dir) {
        setActiveIndex((i) => {
          const next = i + dir;
          if (next < 0) return matches.length - 1;
          if (next >= matches.length) return 0;
          return next;
        });
      },
      confirm() {
        const cmd = matches[activeIndex];
        if (cmd) onSelect(cmd);
      }
    };
  });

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
      <div aria-label="Slash commands" className="vlm-slash-drop">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border-faint px-3 py-1.5">
          <span className="vlm-mono-caps text-[9.5px]">Slash Commands</span>
          <span className="vlm-mono-caps text-[9.5px]">{matches.length}</span>
        </div>

        {/* Command list */}
        <div
          ref={listRef}
          role="listbox"
          aria-label="Available slash commands"
          className="flex-1 overflow-y-auto py-1"
        >
          {matches.length === 0 && (
            <div className="px-3 py-4 text-center text-[12px] text-text-tertiary">
              No commands match &ldquo;/{query}&rdquo;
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
              onClick={() => onSelect(cmd)}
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
    </Popover>
  );
}
