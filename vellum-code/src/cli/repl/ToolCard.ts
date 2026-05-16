import { createElement as h, type ReactElement } from 'react';
import { Box, Text } from 'ink';

interface ToolCardProps {
  name: string;
  state: 'running' | 'done' | 'error';
  /** Short summary of the result — truncated to a single line. */
  preview?: string | undefined;
}

const STATE_GLYPH: Record<ToolCardProps['state'], string> = {
  running: '▸',
  done: '✓',
  error: '✗',
};

const STATE_COLOR: Record<ToolCardProps['state'], string> = {
  running: 'gray',
  done: 'green',
  error: 'red',
};

/**
 * ToolCard — single line per tool call. Compact by design — long
 * `result` payloads compress to ~70 chars + ellipsis. Mirrors the
 * renderer's `ToolCallSummary` collapsed style.
 */
export function ToolCard(props: ToolCardProps): ReactElement {
  const glyph = STATE_GLYPH[props.state];
  const color = STATE_COLOR[props.state];
  const preview = props.preview ? truncate(props.preview, 70) : undefined;

  return h(
    Box,
    { paddingX: 1 },
    h(Text, { color }, `${glyph} `),
    h(Text, { color: 'gray' }, props.name),
    preview && h(Text, { dimColor: true }, `  ${preview}`)
  );
}

function truncate(s: string, max: number): string {
  const oneLine = s.replace(/\s+/g, ' ').trim();
  if (oneLine.length <= max) return oneLine;
  return oneLine.slice(0, max - 1) + '…';
}
