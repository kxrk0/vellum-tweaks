import { createElement as h, type ReactElement } from 'react';
import { Box, Text } from 'ink';

interface ThinkingBlockProps {
  text: string;
  /** When true, render the full text; when false, render a single-line preview. */
  expanded: boolean;
}

/**
 * ThinkingBlock — dim italic stream of the model's reasoning. Tucked
 * inside a single-row preview by default to keep the timeline tight;
 * `/thinking on` (Phase 4) flips `expanded` to render the full body.
 */
export function ThinkingBlock(props: ThinkingBlockProps): ReactElement {
  if (!props.text) return h(Box, null);
  const text = props.expanded
    ? props.text
    : oneLinePreview(props.text);

  return h(
    Box,
    { paddingX: 1, flexDirection: 'column' },
    h(Text, { dimColor: true, italic: true }, text)
  );
}

function oneLinePreview(s: string): string {
  const flat = s.replace(/\s+/g, ' ').trim();
  if (flat.length <= 96) return `thinking · ${flat}`;
  return `thinking · ${flat.slice(0, 95)}…`;
}
