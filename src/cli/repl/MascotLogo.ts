import { createElement as h, Fragment } from 'react';
import { Text } from 'ink';

/**
 * MascotLogo — solid-block V slab, no angle characters. Earlier
 * versions used `╗╔╚╝` box-drawing glyphs which render with thinner
 * weight than `█` in most monospace fonts (Cascadia, JetBrains Mono,
 * Geist Mono) and made the V look broken. This redesign is pure `█`
 * so the visual weight stays uniform on every terminal.
 *
 * Five rows tall, 11 cols wide — preserves the SVG's "wide top
 * narrowing to a point" silhouette while staying compact enough to
 * share the welcome card's left column with brand text.
 */
const SLAB = [
  '███     ███',
  ' ███   ███ ',
  '  ███ ███  ',
  '   █████   ',
  '    ███    ',
];

export function MascotLogo() {
  return h(
    Fragment,
    null,
    SLAB.map((row, i) =>
      h(Text, { key: i, color: 'white', bold: true }, row)
    )
  );
}
