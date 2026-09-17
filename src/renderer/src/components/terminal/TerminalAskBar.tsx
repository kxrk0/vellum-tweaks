import { useCallback, useEffect, useRef, useState } from 'react';
import { CornerDownLeft, WandSparkles, X } from 'lucide-react';
import { toast } from '@/lib/toast';
import { useT } from '@/i18n';

/**
 * "What do I type?" — the door onto `terminalAI.suggest`.
 *
 * The capability shipped whole: channel, main handler, preload bridge and a
 * typed signature in host.ts. Nothing in the renderer had ever called it, so
 * the one thing a terminal cannot answer for you — the flag you half remember —
 * had no surface at all.
 *
 * It types the command onto the prompt line and stops. It does not run it, and
 * it does not offer a Run button: the command arrives where a typed one would,
 * editable, with the cursor after it, and Enter is the user's. A suggestion
 * that executes itself is a suggestion you cannot read first, and this model
 * is the cheap one.
 */
export function TerminalAskBar({
  sessionId,
  cwd,
  history,
  onClose,
}: {
  sessionId: string | null;
  cwd?: string;
  /** Recent command lines, oldest first — context for a follow-up request. */
  history?: string[];
  onClose: () => void;
}) {
  const tt = useT();
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // The request outlives a close; a late answer must not type into a shell the
  // user has moved on from.
  const liveRef = useRef(true);

  useEffect(() => {
    inputRef.current?.focus();
    return () => {
      liveRef.current = false;
    };
  }, []);

  const ask = useCallback(async (): Promise<void> => {
    const prompt = value.trim();
    if (!prompt || busy) return;
    if (!sessionId) {
      toast.error(tt('terminal.askNoSession'));
      return;
    }
    setBusy(true);
    try {
      const command = await window.api.terminalAI.suggest(prompt, { cwd, history });
      if (!liveRef.current) return;
      if (!command) {
        // resolveFastModel returns null with no key anywhere, and the helper
        // swallows provider errors — both reach here as nothing, so say the
        // thing the user can act on rather than "failed".
        toast.error(tt('terminal.askNoModel'));
        return;
      }
      await window.api.terminal.write(sessionId, command);
      onClose();
    } catch {
      if (liveRef.current) toast.error(tt('terminal.askFailed'));
    } finally {
      if (liveRef.current) setBusy(false);
    }
  }, [busy, cwd, history, onClose, sessionId, tt, value]);

  return (
    <div className={busy ? 'vlm-term-ask is-busy' : 'vlm-term-ask'}>
      <WandSparkles size={13} strokeWidth={1.75} className="vlm-term-ask-mark" aria-hidden />
      <input
        ref={inputRef}
        type="text"
        className="vlm-term-ask-input"
        value={value}
        disabled={busy}
        placeholder={busy ? tt('terminal.askBusy') : tt('terminal.askPlaceholder')}
        aria-label={tt('terminal.ask')}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            void ask();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          }
        }}
      />
      {/* The hint says what Enter does, so while the request is in flight it
          says nothing — Enter does not do it yet. The mark carries the wait. */}
      {!busy && (
        <span className="vlm-term-ask-hint">
          <CornerDownLeft size={11} strokeWidth={1.75} aria-hidden />
          {tt('terminal.askInsert')}
        </span>
      )}
      <button
        type="button"
        className="vlm-terminal-icon-btn"
        title={tt('common.close')}
        onClick={onClose}
      >
        <X size={13} strokeWidth={1.75} />
      </button>
    </div>
  );
}
