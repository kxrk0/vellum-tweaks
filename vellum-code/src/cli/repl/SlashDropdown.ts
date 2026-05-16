import { createElement as h, type ReactElement } from 'react';
import { Box, Text } from 'ink';
import { cliSlashCommands, findSlash } from '../bridge/cli-slash-commands';
import { preferredCardWidth } from '../themes';

interface SlashDropdownProps {
  matches: string[];
  selectedIdx: number;
}

const MAX_VISIBLE = 8;

/**
 * SlashDropdown — popover above the Prompt input showing slash
 * suggestions filtered by the in-progress draft. Selection highlight
 * follows the prompt's `selectedIdx` state; Tab inserts, Up/Down
 * navigate, Esc closes (handled by Prompt's `useInput`).
 *
 * Renders the active row's description full-width on the right so
 * users see usage hints without needing /help.
 */
export function SlashDropdown(props: SlashDropdownProps): ReactElement {
  // Window the list to MAX_VISIBLE around the cursor so a 30-item
  // registry doesn't push the whole welcome card off-screen.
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
      marginBottom: 0,
    },
    ...window.map((id, i) => {
      const absoluteIdx = start + i;
      const isActive = absoluteIdx === props.selectedIdx;
      const cmd = findSlash(id) ?? cliSlashCommands.find((c) => c.id === id);
      const usage = cmd?.usage ? ` ${cmd.usage}` : '';
      const description = cmd?.description ?? '';
      return h(
        Box,
        { key: id, justifyContent: 'space-between' },
        h(
          Text,
          { color: isActive ? 'white' : 'gray', bold: isActive },
          isActive ? '› ' : '  ',
          '/',
          id,
          h(Text, { dimColor: !isActive, color: isActive ? 'gray' : undefined }, usage)
        ),
        h(
          Text,
          { dimColor: true, color: isActive ? 'white' : undefined },
          description.slice(0, 50)
        )
      );
    }),
    total > window.length &&
      h(
        Text,
        { dimColor: true },
        `… ${total - window.length} more (↑/↓ to scroll)`
      )
  );
}
