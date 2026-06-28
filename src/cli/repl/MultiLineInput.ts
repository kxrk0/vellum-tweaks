import {
  createElement as h,
  useState,
  type ReactElement,
} from 'react';
import { Box, Text, useInput } from 'ink';

interface MultiLineInputProps {
  placeholder?: string;
  onSubmit(value: string): void;
}

/**
 * MultiLineInput — minimal custom editor for the /multi prompt mode.
 *
 *   Enter           insert newline
 *   Ctrl+D          submit (joined with \n)
 *   Backspace       delete prev char; on col 0 joins with previous line
 *   ←/→             intra-line cursor; wraps across lines at edges
 *   ↑/↓             intra-buffer cursor (NOT history — Prompt handles that)
 *
 * Visual cursor is rendered by splitting the current line into
 * before / under-cursor / after and applying `inverse` style to the
 * under-cursor character. Empty lines show a single inverse space so
 * the cursor is always visible.
 *
 * Single-line mode (Prompt's default) keeps using ink-text-input;
 * this component only mounts when the user types /multi.
 */
export function MultiLineInput(props: MultiLineInputProps): ReactElement {
  const [lines, setLines] = useState<string[]>(['']);
  const [cursorLine, setCursorLine] = useState(0);
  const [cursorCol, setCursorCol] = useState(0);

  useInput((input, key) => {
    if (key.ctrl && input === 'd') {
      const value = lines.join('\n').trim();
      if (!value) return;
      props.onSubmit(value);
      setLines(['']);
      setCursorLine(0);
      setCursorCol(0);
      return;
    }

    if (key.return) {
      const cur = lines[cursorLine] ?? '';
      const before = cur.slice(0, cursorCol);
      const after = cur.slice(cursorCol);
      const next = [...lines];
      next[cursorLine] = before;
      next.splice(cursorLine + 1, 0, after);
      setLines(next);
      setCursorLine(cursorLine + 1);
      setCursorCol(0);
      return;
    }

    if (key.backspace || key.delete) {
      const cur = lines[cursorLine] ?? '';
      if (cursorCol > 0) {
        const next = [...lines];
        next[cursorLine] = cur.slice(0, cursorCol - 1) + cur.slice(cursorCol);
        setLines(next);
        setCursorCol(cursorCol - 1);
      } else if (cursorLine > 0) {
        const prev = lines[cursorLine - 1] ?? '';
        const next = [...lines];
        next[cursorLine - 1] = prev + cur;
        next.splice(cursorLine, 1);
        setLines(next);
        setCursorLine(cursorLine - 1);
        setCursorCol(prev.length);
      }
      return;
    }

    if (key.leftArrow) {
      if (cursorCol > 0) setCursorCol(cursorCol - 1);
      else if (cursorLine > 0) {
        const prevLen = (lines[cursorLine - 1] ?? '').length;
        setCursorLine(cursorLine - 1);
        setCursorCol(prevLen);
      }
      return;
    }
    if (key.rightArrow) {
      const cur = lines[cursorLine] ?? '';
      if (cursorCol < cur.length) setCursorCol(cursorCol + 1);
      else if (cursorLine < lines.length - 1) {
        setCursorLine(cursorLine + 1);
        setCursorCol(0);
      }
      return;
    }
    if (key.upArrow) {
      if (cursorLine > 0) {
        setCursorLine(cursorLine - 1);
        setCursorCol(Math.min(cursorCol, (lines[cursorLine - 1] ?? '').length));
      }
      return;
    }
    if (key.downArrow) {
      if (cursorLine < lines.length - 1) {
        setCursorLine(cursorLine + 1);
        setCursorCol(Math.min(cursorCol, (lines[cursorLine + 1] ?? '').length));
      }
      return;
    }

    if (input && !key.ctrl && !key.meta && !key.tab) {
      const cur = lines[cursorLine] ?? '';
      const before = cur.slice(0, cursorCol);
      const after = cur.slice(cursorCol);
      const next = [...lines];
      next[cursorLine] = before + input + after;
      setLines(next);
      setCursorCol(cursorCol + input.length);
    }
  });

  // Render: each line, cursor block injected on the active line.
  return h(
    Box,
    { flexDirection: 'column' },
    ...lines.map((line, i) => {
      if (i !== cursorLine) {
        return h(Text, { key: i, color: 'white' }, line || ' ');
      }
      const before = line.slice(0, cursorCol);
      const at = line[cursorCol] ?? ' ';
      const after = line.slice(cursorCol + 1);
      return h(
        Box,
        { key: i },
        h(Text, { color: 'white' }, before),
        h(Text, { inverse: true }, at),
        h(Text, { color: 'white' }, after)
      );
    })
  );
}
