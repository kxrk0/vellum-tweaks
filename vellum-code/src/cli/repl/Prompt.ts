import { createElement as h, useEffect, useMemo, useState, type ReactElement } from 'react';
import { Box, Text, useInput } from 'ink';
import TextInput from 'ink-text-input';
import { preferredBorderStyle, preferredCardWidth } from '../themes';
import { appendHistory, loadHistory } from '../bridge/history-store';
import { createSlashDispatcher } from '../bridge/slash-dispatcher';
import { SlashDropdown } from './SlashDropdown';
import { MentionDropdown } from './MentionDropdown';
import { Spinner } from './Spinner';
import { MultiLineInput } from './MultiLineInput';

interface PromptProps {
  busy: boolean;
  files: string[];
  onSubmit: (text: string) => void;
  multilineMode?: boolean;
}

const dispatcher = createSlashDispatcher();
const MENTION_MAX_RESULTS = 60;

function matchMention(value: string): { partial: string; spanStart: number } | null {
  // Find a trailing `@<no-space>` at the end of the draft. The user is
  // mid-typing a mention iff their cursor is right after the partial,
  // which we approximate by "end of string" since ink-text-input keeps
  // the cursor at the tail in single-line mode.
  const m = value.match(/(?:^|\s)@(\S*)$/);
  if (!m) return null;
  return {
    partial: m[1] ?? '',
    spanStart: value.length - m[0].length + m[0].indexOf('@'),
  };
}

function rankFiles(partial: string, files: string[]): string[] {
  if (!partial) return files.slice(0, MENTION_MAX_RESULTS);
  const p = partial.toLowerCase();
  const scored: Array<{ path: string; score: number }> = [];
  for (const file of files) {
    const f = file.toLowerCase();
    let score = 0;
    if (f.startsWith(p)) score = 100;
    else if (f.includes('/' + p)) score = 80;
    else if (f.includes(p)) score = 50;
    else continue;
    // Bonus for shorter paths (more specific match).
    score -= file.length * 0.05;
    scored.push({ path: file, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, MENTION_MAX_RESULTS).map((s) => s.path);
}

/**
 * Prompt — bordered single-line input with four overlays / behaviours:
 *
 *   1. Token chip       — `~N tok` right-aligned when draft > 24 chars
 *   2. History nav      — ↑/↓ scroll `~/.vellum/cli/history.json`
 *   3. Slash dropdown   — when draft starts with `/`
 *   4. Mention dropdown — when an `@<partial>` token ends the draft
 *
 * Dropdown precedence: slash > mention > history. Tab inserts the
 * highlighted entry from whichever dropdown is open; Esc closes the
 * dropdown back into normal nav mode.
 */
export function Prompt(props: PromptProps): ReactElement {
  const [value, setValue] = useState('');
  const [tokens, setTokens] = useState(0);
  const [history, setHistory] = useState<string[]>(() => loadHistory());
  const [historyIdx, setHistoryIdx] = useState<number | null>(null);
  const [draftBeforeNav, setDraftBeforeNav] = useState('');
  const [slashIdx, setSlashIdx] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [mentionIdx, setMentionIdx] = useState(0);
  const [mentionDismissed, setMentionDismissed] = useState(false);

  useEffect(() => {
    setTokens(Math.max(Math.ceil(value.length / 4), value.split(/\s+/).filter(Boolean).length));
  }, [value]);

  const slashMatches = useMemo<string[]>(() => {
    if (!value.startsWith('/')) return [];
    return dispatcher.complete(value.split(/\s/)[0] ?? '/');
  }, [value]);
  const slashOpen = slashMatches.length > 0 && !slashDismissed && !props.busy;

  const mention = useMemo(() => (slashOpen ? null : matchMention(value)), [value, slashOpen]);
  const mentionMatches = useMemo<string[]>(() => {
    if (!mention) return [];
    return rankFiles(mention.partial, props.files);
  }, [mention, props.files]);
  const mentionOpen = mention !== null && mentionMatches.length > 0 && !mentionDismissed && !props.busy;

  useEffect(() => {
    if (slashIdx >= slashMatches.length) setSlashIdx(0);
  }, [slashMatches, slashIdx]);
  useEffect(() => {
    if (mentionIdx >= mentionMatches.length) setMentionIdx(0);
  }, [mentionMatches, mentionIdx]);

  useInput(
    (_input, key) => {
      if (props.busy) return;

      if (slashOpen) {
        if (key.escape) return setSlashDismissed(true);
        if (key.tab) {
          const pick = slashMatches[slashIdx];
          if (pick) {
            const rest = value.includes(' ') ? value.slice(value.indexOf(' ')) : '';
            setValue('/' + pick + rest);
          }
          return;
        }
        if (key.upArrow) return setSlashIdx((i) => Math.max(0, i - 1));
        if (key.downArrow) return setSlashIdx((i) => Math.min(slashMatches.length - 1, i + 1));
      }

      if (mentionOpen && mention) {
        if (key.escape) return setMentionDismissed(true);
        if (key.tab) {
          const pick = mentionMatches[mentionIdx];
          if (pick) {
            const before = value.slice(0, mention.spanStart);
            setValue(`${before}@${pick} `);
          }
          return;
        }
        if (key.upArrow) return setMentionIdx((i) => Math.max(0, i - 1));
        if (key.downArrow)
          return setMentionIdx((i) => Math.min(mentionMatches.length - 1, i + 1));
      }

      // Plain history navigation (no dropdown intercepting).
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
    setMentionDismissed(false);
    setValue('');
    props.onSubmit(trimmed);
  }

  function handleChange(newValue: string): void {
    if (historyIdx !== null && newValue !== history[historyIdx]) {
      setHistoryIdx(null);
    }
    if (slashDismissed && !newValue.startsWith('/')) setSlashDismissed(false);
    if (mentionDismissed && !newValue.includes('@')) setMentionDismissed(false);
    setValue(newValue);
  }

  if (props.busy) {
    return h(
      Box,
      { borderStyle: preferredBorderStyle(), borderColor: 'gray', paddingX: 1, width: preferredCardWidth() },
      h(Spinner, { label: 'working', color: 'gray' })
    );
  }

  // Multi-line mode swaps ink-text-input for the custom MultiLineInput;
  // Ctrl+D submits, Enter inserts newline. Slash/mention dropdowns
  // disable in this mode — switch back via /single before using them.
  if (props.multilineMode) {
    return h(
      Box,
      { flexDirection: 'column' },
      h(
        Box,
        {
          borderStyle: preferredBorderStyle(),
          borderColor: 'gray',
          paddingX: 1,
          width: preferredCardWidth(),
          flexDirection: 'column',
        },
        h(MultiLineInput, { onSubmit: handleSubmit })
      ),
      h(
        Box,
        { paddingX: 1 },
        h(Text, { dimColor: true }, 'multiline · Enter=newline · Ctrl+D=submit · /single to exit')
      )
    );
  }

  return h(
    Box,
    { flexDirection: 'column' },
    slashOpen && h(SlashDropdown, { matches: slashMatches, selectedIdx: slashIdx }),
    !slashOpen && mentionOpen &&
      h(MentionDropdown, { matches: mentionMatches, selectedIdx: mentionIdx }),
    h(
      Box,
      { borderStyle: preferredBorderStyle(), borderColor: 'gray', paddingX: 1, width: preferredCardWidth() },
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
