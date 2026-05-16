import { createElement as h, useEffect, useState, type ReactElement } from 'react';
import { Box, Text, useInput } from 'ink';
import TextInput from 'ink-text-input';
import { preferredBorderStyle } from '../themes';
import { appendHistory, loadHistory } from '../bridge/history-store';

interface PromptProps {
  busy: boolean;
  onSubmit: (text: string) => void;
}

/**
 * Prompt — bordered single-line input with a `>` cursor prefix.
 *
 * Live token chip — right-aligned `~N tok` once the draft exceeds 24
 * chars. Char/4 heuristic; cheap enough for every keystroke.
 *
 * History navigation — ↑/↓ scroll through previously submitted user
 * prompts (persisted at `~/.vellum/cli/history.json`, capped at 256,
 * consecutive duplicates collapsed). The draft the user was composing
 * before they hit ↑ is preserved and restored when they ↓ past the
 * newest history entry.
 */
export function Prompt(props: PromptProps): ReactElement {
  const [value, setValue] = useState('');
  const [tokens, setTokens] = useState(0);
  const [history, setHistory] = useState<string[]>(() => loadHistory());
  const [historyIdx, setHistoryIdx] = useState<number | null>(null);
  const [draftBeforeNav, setDraftBeforeNav] = useState('');

  useEffect(() => {
    setTokens(Math.max(Math.ceil(value.length / 4), value.split(/\s+/).filter(Boolean).length));
  }, [value]);

  // ↑/↓ history navigation. Detached from TextInput's own handling —
  // it ignores arrows so this is the only consumer.
  useInput(
    (_input, key) => {
      if (props.busy) return;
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
    setValue('');
    props.onSubmit(trimmed);
  }

  // When the user starts typing again after navigating history, exit
  // nav mode so further ↑ goes back to navigating from the newest.
  function handleChange(newValue: string): void {
    if (historyIdx !== null && newValue !== history[historyIdx]) {
      setHistoryIdx(null);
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
  );
}
