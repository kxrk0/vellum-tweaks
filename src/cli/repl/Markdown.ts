import { createElement as h, Fragment, type ReactElement } from 'react';
import { Box, Text } from 'ink';

/**
 * Markdown — block + inline renderer for assistant text.
 *
 * Block grammar (line-anchored):
 *   # heading        → bold + bright color (uppercase for h1)
 *   ## heading       → bold
 *   ### heading      → bold dim
 *   - / * item       → "• item"
 *   ``` fence …      → bordered code block
 *
 * Inline grammar (within plain lines + bullets):
 *   **bold**         → <Text bold>
 *   _italic_         → <Text italic>
 *   `code`           → cyan inline mono
 *
 * Anything that doesn't match a rule passes through unchanged so the
 * terminal's monospace flow stays predictable.
 */

const INLINE_RE = /(\*\*[^*\n]+\*\*|_[^_\n]+_|`[^`\n]+`)/g;

function renderInlineSegments(text: string, keyBase: string): ReactElement {
  if (!INLINE_RE.test(text)) {
    INLINE_RE.lastIndex = 0;
    return h(Text, null, text);
  }
  INLINE_RE.lastIndex = 0;
  const parts = text.split(INLINE_RE);
  return h(
    Fragment,
    null,
    ...parts.map((part, i) => {
      if (part.startsWith('**') && part.endsWith('**')) {
        return h(Text, { key: `${keyBase}-${i}`, bold: true }, part.slice(2, -2));
      }
      if (part.startsWith('_') && part.endsWith('_')) {
        return h(Text, { key: `${keyBase}-${i}`, italic: true }, part.slice(1, -1));
      }
      if (part.startsWith('`') && part.endsWith('`')) {
        return h(Text, { key: `${keyBase}-${i}`, color: 'cyan' }, part.slice(1, -1));
      }
      return h(Text, { key: `${keyBase}-${i}` }, part);
    })
  );
}

export function renderInlineMarkdown(text: string): ReactElement {
  // Block pass: walk lines, emit per-block components.
  const lines = text.split('\n');
  const out: ReactElement[] = [];
  let fenceLines: string[] | null = null;
  let fenceLang = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const trimmed = line.trimEnd();

    // Code fence open/close.
    if (trimmed.startsWith('```')) {
      if (fenceLines === null) {
        fenceLines = [];
        fenceLang = trimmed.slice(3).trim();
      } else {
        out.push(
          h(
            Box,
            {
              key: `fence-${i}`,
              borderStyle: 'round',
              borderColor: 'gray',
              flexDirection: 'column',
              paddingX: 1,
              marginY: 0,
            },
            fenceLang &&
              h(Text, { key: 'lang', dimColor: true, italic: true }, fenceLang),
            ...fenceLines.map((l, j) => h(Text, { key: `l-${j}`, color: 'cyan' }, l))
          )
        );
        fenceLines = null;
        fenceLang = '';
      }
      continue;
    }
    if (fenceLines !== null) {
      fenceLines.push(line);
      continue;
    }

    // Heading.
    if (/^#{1,3} /.test(trimmed)) {
      const depth = trimmed.match(/^(#+)/)![1]!.length;
      const body = trimmed.slice(depth + 1);
      out.push(
        h(
          Text,
          {
            key: `h-${i}`,
            bold: true,
            color: depth === 1 ? 'white' : undefined,
            dimColor: depth === 3,
          },
          depth === 1 ? body.toUpperCase() : body
        )
      );
      continue;
    }

    // Bullet.
    const bullet = trimmed.match(/^(\s*)[-*] (.+)$/);
    if (bullet) {
      const [, indent, body] = bullet;
      out.push(
        h(
          Box,
          { key: `b-${i}` },
          h(Text, { dimColor: true }, `${indent}• `),
          renderInlineSegments(body ?? '', `b-${i}`)
        )
      );
      continue;
    }

    // Plain line with inline pass.
    if (trimmed.length === 0) {
      out.push(h(Text, { key: `e-${i}` }, ''));
    } else {
      out.push(h(Box, { key: `p-${i}` }, renderInlineSegments(line, `p-${i}`)));
    }
  }

  // Unclosed fence — flush whatever we accumulated as raw text.
  if (fenceLines !== null) {
    out.push(
      h(
        Box,
        { key: 'fence-unclosed', flexDirection: 'column' },
        ...fenceLines.map((l, j) => h(Text, { key: `u-${j}`, color: 'cyan' }, l))
      )
    );
  }

  return h(Fragment, null, ...out);
}
