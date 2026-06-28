import { createElement as h, type ReactElement } from 'react';
import { Box, Text } from 'ink';
import { preferredCardWidth } from '../themes';

interface MentionDropdownProps {
  matches: string[];
  selectedIdx: number;
}

const MAX_VISIBLE = 8;

/**
 * MentionDropdown — popover above the Prompt input listing workspace
 * files matching the in-progress `@<partial>` token. Mirrors
 * SlashDropdown's layout (rounded gray border, 8-row window with a
 * `… N more` hint) so the two overlays feel like siblings.
 */
export function MentionDropdown(props: MentionDropdownProps): ReactElement {
  const total = props.matches.length;
  const half = Math.floor(MAX_VISIBLE / 2);
  let start = Math.max(0, props.selectedIdx - half);
  const end = Math.min(total, start + MAX_VISIBLE);
  if (end - start < MAX_VISIBLE) start = Math.max(0, end - MAX_VISIBLE);
  const window = props.matches.slice(start, end);

  return h(
    Box,
    {
      borderStyle: 'round',
      borderColor: 'gray',
      flexDirection: 'column',
      paddingX: 1,
      width: preferredCardWidth(),
    },
    ...window.map((file, i) => {
      const absoluteIdx = start + i;
      const active = absoluteIdx === props.selectedIdx;
      return h(
        Text,
        {
          key: file,
          color: active ? 'white' : 'gray',
          bold: active,
        },
        active ? '› ' : '  ',
        '@',
        file
      );
    }),
    total > window.length &&
      h(Text, { dimColor: true }, `… ${total - window.length} more (↑/↓ to scroll)`)
  );
}
