import { createElement as h, Fragment } from 'react';
import { Text } from 'ink';

/**
 * MascotLogo — ASCII translation of the Vellum "V slab" SVG mark
 * (`M4 5 L10 5 L16 19 L22 5 L28 5 L16 27 Z`). Seven rows, fixed-width
 * monospace, white on charcoal. Kept compact (≤22 cols) to share the
 * welcome card's left column with brand text.
 */
const SLAB = [
  '██╗   ██╗',
  '██║   ██║',
  '██║   ██║',
  '╚██╗ ██╔╝',
  ' ╚████╔╝ ',
  '  ╚██╔╝  ',
  '   ╚═╝   ',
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
