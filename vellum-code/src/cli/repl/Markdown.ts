import { createElement as h, Fragment, type ReactElement } from 'react';
import { Text } from 'ink';

/**
 * Markdown — inline-only renderer for assistant text. Supports
 *   **bold**        → <Text bold>
 *   _italic_        → <Text italic>
 *   `code`          → <Text color="cyan" backgroundColor="gray">
 *
 * Block-level constructs (headings, lists, fences) pass through
 * unparsed; the timeline's monospace flow already makes them legible.
 */
const SEGMENT_RE = /(\*\*[^*\n]+\*\*|_[^_\n]+_|`[^`\n]+`)/g;

export function renderInlineMarkdown(text: string): ReactElement {
  if (!SEGMENT_RE.test(text)) {
    SEGMENT_RE.lastIndex = 0;
    return h(Text, null, text);
  }
  SEGMENT_RE.lastIndex = 0;

  const parts = text.split(SEGMENT_RE);
  return h(
    Fragment,
    null,
    ...parts.map((part, i) => {
      if (part.startsWith('**') && part.endsWith('**')) {
        return h(Text, { key: i, bold: true }, part.slice(2, -2));
      }
      if (part.startsWith('_') && part.endsWith('_')) {
        return h(Text, { key: i, italic: true }, part.slice(1, -1));
      }
      if (part.startsWith('`') && part.endsWith('`')) {
        return h(Text, { key: i, color: 'cyan' }, part.slice(1, -1));
      }
      return h(Text, { key: i }, part);
    })
  );
}
