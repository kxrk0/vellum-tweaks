import { createElement as h, useEffect, useState, type ReactElement } from 'react';
import { Box, Text } from 'ink';

interface ToolCardProps {
  name: string;
  state: 'running' | 'done' | 'error';
  /** Short summary of the result — truncated to a single line. */
  preview?: string | undefined;
}

const STATE_COLOR: Record<ToolCardProps['state'], string> = {
  running: 'gray',
  done: 'green',
  error: 'red',
};

const SPIN_FRAMES = ['⟳', '⟲'];

/**
 * ToolCard — single line per tool call. Compact by design — long
 * `result` payloads compress to ~70 chars + ellipsis. Mirrors the
 * renderer's `ToolCallSummary` collapsed style.
 */
export function ToolCard(props: ToolCardProps): ReactElement {
  const [tick, setTick] = useState(0);
  const [startedAt] = useState(() => Date.now());

  useEffect(() => {
    if (props.state !== 'running') return;
    const id = setInterval(() => setTick((t) => t + 1), 200);
    return () => clearInterval(id);
  }, [props.state]);

  const color = STATE_COLOR[props.state];
  const preview = props.preview ? truncate(props.preview, 70) : undefined;

  // Running > 2s gets the spinning glyph + elapsed seconds tag.
  const elapsedMs = Date.now() - startedAt;
  const glyph =
    props.state === 'done'
      ? '✓'
      : props.state === 'error'
        ? '✗'
        : elapsedMs > 2000
          ? SPIN_FRAMES[tick % SPIN_FRAMES.length]!
          : '▸';
  const elapsedLabel =
    props.state === 'running' && elapsedMs > 2000
      ? `  ${(elapsedMs / 1000).toFixed(1)}s`
      : '';

  return h(
    Box,
    { paddingX: 1 },
    h(Text, { color }, `${glyph} `),
    h(Text, { color: 'gray' }, props.name),
    elapsedLabel && h(Text, { dimColor: true }, elapsedLabel),
    preview && h(Text, { dimColor: true }, `  ${preview}`)
  );
}

function truncate(s: string, max: number): string {
  const oneLine = s.replace(/\s+/g, ' ').trim();
  if (oneLine.length <= max) return oneLine;
  return oneLine.slice(0, max - 1) + '…';
}
