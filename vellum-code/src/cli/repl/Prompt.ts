import { createElement as h, useEffect, useMemo, useState, type ReactElement } from 'react';
import { Box, Text, useInput } from 'ink';
import TextInput from 'ink-text-input';
import { preferredBorderStyle } from '../themes';
import { appendHistory, loadHistory } from '../bridge/history-store';
import { createSlashDispatcher } from '../bridge/slash-dispatcher';
import { SlashDropdown } from './SlashDropdown';

interface PromptProps {
  busy: boolean;
  onSubmit: (text: string) => void;
}

const dispatcher = createSlashDispatcher();

/**
 * Prompt — bordered single-line input with three overlays / behaviours:
 *
 *   1. Token chip       — `~N tok` right-aligned when draft > 24 chars
 *   2. History nav      — ↑/↓ scroll `~/.vellum/cli/history.json` (256-cap)
 *   3. Slash dropdown   — opens when draft starts with `/`; Tab inserts,
 *                         Up/Down/Esc navigate, Enter submits as usual.
 *
 * Slash mode takes precedence over history nav for the arrow keys —
 * the user's mental model is "I'm picking a command, not a previous
 * prompt." Esc closes the dropdown back into normal nav mode.
 */
export function Prompt(props: PromptProps): ReactElement {
  const [value, setValue] = useState('');
  const [tokens, setTokens] = useState(0);
  const [history, setHistory] = useState<string[]>(() => loadHistory());
  const [historyIdx, setHistoryIdx] = useState<number | null>(null);
  const [draftBeforeNav, setDraftBeforeNav] = useState('');
  const [slashIdx, setSlashIdx] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);

  useEffect(() => {
    setTokens(Math.max(Math.ceil(value.length / 4), value.split(/\s+/).filter(Boolean).length));
  }, [value]);

  // Slash-mode matches — recomputed on every draft change.
  const slashMatches = useMemo<string[]>(() => {
    if (!value.startsWith('/')) return [];
    return dispatcher.complete(value.split(/\s/)[0] ?? '/');
  }, [value]);

  const slashOpen = slashMatches.length > 0 && !slashDismissed && !props.busy;

  useEffect(() => {
    // Reset selection when the match set changes so the cursor never
    // points past the new end.
    if (slashIdx >= slashMatches.length) setSlashIdx(0);
  }, [slashMatches, slashIdx]);

  useInput(
    (_input, key) => {
      if (props.busy) return;

      // ── Slash dropdown takes the arrow keys when open ─────────
      if (slashOpen) {
        if (key.escape) {
          setSlashDismissed(true);
          return;
        }
        if (key.tab) {
          const pick = slashMatches[slashIdx];
          if (pick) {
            const rest = value.includes(' ') ? value.slice(value.indexOf(' ')) : '';
            setValue('/' + pick + rest);
          }
          return;
        }
        if (key.upArrow) {
          setSlashIdx((i) => Math.max(0, i - 1));
          return;
        }
        if (key.downArrow) {
          setSlashIdx((i) => Math.min(slashMatches.length - 1, i + 1));
          return;
        }
      }

      // ── History navigation when slash isn't open ──────────────
      if (key.upArrow) {
        if (history.length === 0) return;
        if (historyIdx === null) {
          setDraftBeforeNav(value);
          const next = history.length - 1;
          setHistoryIdx(next);
          setValue(history[next] ?? '');
        } else if (historyIdx > 0) {
          const next = historyIdx - 1;
          setHistoryIdx(next);
          setValue(history[next] ?? '');
        }
      } else if (key.downArrow) {
        if (historyIdx === null) return;
        const last = history.length - 1;
        if (historyIdx < last) {
          const next = historyIdx + 1;
          setHistoryIdx(next);
          setValue(history[next] ?? '');
        } else {
          setHistoryIdx(null);
          setValue(draftBeforeNav);
        }
      }
    },
    { isActive: !props.busy }
  );

  function handleSubmit(submitted: string): void {
    const trimmed = submitted.trim();
    if (!trimmed) return;
    const next = appendHistory(trimmed);
    setHistory(next);
    setHistoryIdx(null);
    setDraftBeforeNav('');
    setSlashDismissed(false);
    setValue('');
    props.onSubmit(trimmed);
  }

  function handleChange(newValue: string): void {
    if (historyIdx !== null && newValue !== history[historyIdx]) {
      setHistoryIdx(null);
    }
    // Re-arm the dropdown if the user types another `/` after dismissing.
    if (slashDismissed && !newValue.startsWith('/')) {
      setSlashDismissed(false);
    }
    setValue(newValue);
  }

  if (props.busy) {
    return h(
      Box,
      { borderStyle: preferredBorderStyle(), borderColor: 'gray', paddingX: 1, width: 84 },
      h(Text, { color: 'gray' }, '› '),
      h(Text, { dimColor: true, italic: true }, 'working…')
    );
  }

  return h(
    Box,
    { flexDirection: 'column' },
    slashOpen && h(SlashDropdown, { matches: slashMatches, selectedIdx: slashIdx }),
    h(
      Box,
      { borderStyle: preferredBorderStyle(), borderColor: 'gray', paddingX: 1, width: 84 },
      h(Text, { color: 'gray' }, '› '),
      h(
        Box,
        { flexGrow: 1 },
        h(TextInput, {
          value,
          onChange: handleChange,
          onSubmit: handleSubmit,
          placeholder: 'Type a message — / for slash, @ for files, ↑/↓ for history',
        })
      ),
      value.length > 24 &&
        h(Box, { marginLeft: 2 }, h(Text, { dimColor: true }, `~${tokens} tok`))
    )
  );
}
