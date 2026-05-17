/**
 * SlashHelpOverlay — modal that lists every available slash command.
 *
 * Listens for the `vlm:slash-help` CustomEvent (dispatched by the /help
 * slash command). Renders a centred popover with the full command list.
 * Clicking a row executes that command's handler and closes the overlay,
 * so /help also doubles as a "command palette by mouse" for users who
 * didn't memorise the slash names.
 *
 * Esc / click-outside / X button all close the overlay.
 */

import { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { SlashCommand } from '@/lib/slash-commands';

export function SlashHelpOverlay() {
  const [open, setOpen] = useState(false);
  const [commands, setCommands] = useState<SlashCommand[]>([]);

  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    function onHelp(e: Event): void {
      const detail = (e as CustomEvent<{ commands: SlashCommand[] }>).detail;
      if (!detail?.commands) return;
      // Filter visible only; sort by id for predictable scan order.
      const visible = detail.commands
        .filter((c) => c.visible !== false)
        .slice()
        .sort((a, b) => a.id.localeCompare(b.id));
      setCommands(visible);
      setOpen(true);
    }
    window.addEventListener('vlm:slash-help', onHelp);
    return () => window.removeEventListener('vlm:slash-help', onHelp);
  }, []);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent): void {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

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
        className="vlm-surface-card flex max-h-[70vh] w-[480px] flex-col overflow-hidden shadow-[0_24px_60px_-12px_rgba(0,0,0,0.7)]"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="slash-help-title"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border-faint px-4 py-2.5">
          <div className="flex items-baseline gap-2">
            <span
              id="slash-help-title"
              className="text-[13px] font-semibold text-text-primary"
            >
              Slash commands
            </span>
            <span className="vlm-mono-caps text-[9.5px] text-text-muted">
              {commands.length}
            </span>
          </div>
          <button
            type="button"
            onClick={close}
            className="rounded p-1 text-text-tertiary transition-colors hover:bg-bg-elevated hover:text-text-primary focus-visible:outline focus-visible:outline-1 focus-visible:outline-text-primary"
            aria-label="Close"
          >
            <X size={13} />
          </button>
        </div>

        {/* Hint row */}
        <div className="border-b border-border-faint bg-bg-elevated/40 px-4 py-1.5 text-[11px] text-text-tertiary">
          Type the label in the chat input or click a row to run.
        </div>

        {/* Command list */}
        <div className="flex-1 overflow-y-auto py-1">
          {commands.map((cmd) => (
            <button
              key={cmd.id}
              type="button"
              onClick={() => runCommand(cmd)}
              className={cn(
                'flex w-full flex-col gap-0.5 px-4 py-2 text-left transition-colors',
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

        {/* Footer */}
        <div className="border-t border-border-faint px-4 py-1.5 text-[10.5px] text-text-muted">
          Press <kbd className="rounded border border-border-faint bg-bg-elevated px-1 py-px font-mono text-[10px]">Esc</kbd> to close
        </div>
      </div>
    </div>
  );
}
