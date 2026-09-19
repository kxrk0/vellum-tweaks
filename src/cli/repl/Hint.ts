import { createElement as h, type ReactElement } from 'react';
import { Box, Text } from 'ink';

interface HintProps {
  permissionMode: string;
  modelShort: string;
  busy: boolean;
  /** Optional context-budget fill ratio (0..1). Renders 5-segment bar. */
  contextFill?: number;
}

const BAR_SEGS = 5;

function contextBar(ratio: number): { glyph: string; color: string } {
  const filled = Math.max(0, Math.min(BAR_SEGS, Math.round(ratio * BAR_SEGS)));
  const glyph = '▰'.repeat(filled) + '▱'.repeat(BAR_SEGS - filled);
  const color = ratio < 0.5 ? 'green' : ratio < 0.8 ? 'yellow' : 'red';
  return { glyph, color };
}

/**
 * Hint — bottom status row. Mirrors `ConversationStatusBar` in the
 * renderer: permission-mode pill, model nickname, then a rotating
 * hint hammered on the user's current state (idle vs busy).
 */
export function Hint(props: HintProps): ReactElement {
  // `ask` is the one that changes what the agent may do — it cannot write.
  // There used to be a red branch above this for `agent-yolo`, a mode that
  // does not exist: `setMode` fell back to `agent`, so the pill showed the
  // auto-apply warning colour over a session that prompted for every diff.
  const modeColor = props.permissionMode === 'ask' ? 'yellow' : 'gray';

  const hintText = props.busy
    ? 'Esc to abort · /thinking on|off · /compact to summarize'
    : '/ for slash · @ to attach file · Ctrl+C twice to exit';

  const bar = props.contextFill !== undefined ? contextBar(props.contextFill) : null;

  return h(
    Box,
    { paddingX: 1, paddingTop: 0 },
    h(Text, { color: modeColor }, props.permissionMode),
    h(Text, { dimColor: true }, ' · '),
    h(Text, { color: 'gray' }, props.modelShort),
    bar &&
      h(
        Text,
        { dimColor: true },
        ' · ',
        h(Text, { color: bar.color }, bar.glyph)
      ),
    h(Text, { dimColor: true }, ' · '),
    h(Text, { dimColor: true }, hintText)
  );
}
