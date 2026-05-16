import { createElement as h, type ReactElement } from 'react';
import { Box, Text } from 'ink';

interface HintProps {
  permissionMode: string;
  modelShort: string;
  busy: boolean;
}

/**
 * Hint — bottom status row. Mirrors `ConversationStatusBar` in the
 * renderer: permission-mode pill, model nickname, then a rotating
 * hint hammered on the user's current state (idle vs busy).
 */
export function Hint(props: HintProps): ReactElement {
  const modeColor =
    props.permissionMode === 'agent-yolo'
      ? 'red'
      : props.permissionMode === 'ask'
        ? 'yellow'
        : 'gray';

  const hintText = props.busy
    ? 'Esc to abort · /thinking on|off · /compact to summarize'
    : '/ for slash · @ to attach file · Ctrl+C twice to exit';

  return h(
    Box,
    { paddingX: 1, paddingTop: 0 },
    h(Text, { color: modeColor }, props.permissionMode),
    h(Text, { dimColor: true }, ' · '),
    h(Text, { color: 'gray' }, props.modelShort),
    h(Text, { dimColor: true }, ' · '),
    h(Text, { dimColor: true }, hintText)
  );
}
