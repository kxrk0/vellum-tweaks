import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { toast } from '@/lib/toast';
import { useT } from '@/i18n';

/**
 * "What went wrong?" — the door onto `terminalAI.explain`.
 *
 * The other half of the terminal's AI helper. `suggest` turns a sentence into
 * a command and has had a surface since the ask bar; `explain` turns a failure
 * into two lines — what broke and what to do — and had none: built, handled in
 * main, bridged, typed in host.ts, on `ipc-wiring.test.ts`'s doorless list.
 *
 * It appears only after a command FAILS, which the panel knows exactly: OSC
 * 133 `D;<exit>` fires at the next prompt, and the same markers that let "send
 * to chat" lift the last command give this its payload. The alternative was a
 * button in the toolbar that is wrong nine times out of ten — the register
 * here is the Changes panel's, where Pull appears only when there is something
 * to pull.
 *
 * A failed command with no next step is the anti-pattern the guidance names
 * (error without recovery path), so this is a recovery path and nothing more:
 * it says what happened, offers one action, and never runs anything. The exit
 * NUMBER is deliberately not shown — bash sends the real code, and the
 * PowerShell integration sends 1 for every failure, so printing it would be a
 * wrong fact on one of the two shells this app ships with.
 */
export function TerminalFailBar({
  /** The failed command and its output, already lifted from the buffer. */
  read,
  cwd,
  onClose,
}: {
  read: () => string | null;
  cwd?: string;
  onClose: () => void;
}) {
  const tt = useT();
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  // A late answer must not land in a bar the user has closed.
  const liveRef = useRef(true);
  useEffect(
    () => () => {
      liveRef.current = false;
    },
    []
  );

  const explain = useCallback(async (): Promise<void> => {
    if (busy) return;
    const text = read();
    if (!text) {
      toast.error(tt('terminal.explainNothing'));
      return;
    }
    setBusy(true);
    try {
      const command = text.split('\n')[0] ?? '';
      const said = await window.api.terminalAI.explain(text, { command, cwd });
      if (!liveRef.current) return;
      // The helper swallows provider errors and returns null with no key
      // anywhere, so both arrive as nothing — say the one the user can act on.
      if (!said) {
        toast.error(tt('terminal.askNoModel'));
        return;
      }
      setAnswer(said);
    } catch {
      if (liveRef.current) toast.error(tt('terminal.askFailed'));
    } finally {
      if (liveRef.current) setBusy(false);
    }
  }, [busy, cwd, read, tt]);

  return (
    <div
      className={busy ? 'vlm-term-fail is-busy' : 'vlm-term-fail'}
      // Announced where it is, without taking focus off the shell the user is
      // still typing in. The mark and the words carry the state; the colour
      // only agrees with them.
      role="status"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <AlertTriangle size={13} strokeWidth={1.75} className="vlm-term-fail-mark" aria-hidden />
      <span className="vlm-term-fail-text">
        {answer ?? (busy ? tt('terminal.explaining') : tt('terminal.failed'))}
      </span>
      {!answer && (
        <button
          type="button"
          className="vlm-term-fail-action"
          disabled={busy}
          onClick={() => void explain()}
        >
          {tt('terminal.explain')}
        </button>
      )}
      <button
        type="button"
        className="vlm-terminal-icon-btn"
        title={tt('common.close')}
        aria-label={tt('common.close')}
        onClick={onClose}
      >
        <X size={13} strokeWidth={1.75} />
      </button>
    </div>
  );
}
