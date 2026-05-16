import { createElement as h, Fragment, type ReactElement } from 'react';
import { Box, Text, useInput } from 'ink';
import { renderUnifiedDiff } from './diff-render';
import type { DiffHandler, DiffRequest } from '../bridge/diff-handler';

interface DiffPromptProps {
  request: DiffRequest;
  pendingCount: number;
  handler: DiffHandler;
}

/**
 * DiffPrompt — bordered panel above the main prompt that shows the
 * agent's proposed edit and waits for a single keystroke:
 *
 *   a / Enter  apply
 *   s          reject (skip)
 *   e          open $EDITOR on the proposed text, then apply the
 *              user's version
 *
 * When the queue has 3+ pending diffs, two extra keys surface:
 *   A          apply all (drain queue as 'apply')
 *   R          reject all (drain queue as 'reject')
 *
 * Renders a Myers-style unified diff body — large files truncate to
 * 200 visible rows + a "(truncated)" marker.
 */
export function DiffPrompt(props: DiffPromptProps): ReactElement {
  useInput((input, key) => {
    if (key.return || input === 'a') {
      props.handler.decideActive('apply');
      return;
    }
    if (input === 's') {
      props.handler.decideActive('reject');
      return;
    }
    if (input === 'e') {
      // setImmediate so the editor spawn happens outside the React
      // event cycle — Ink isn't repainting while spawnSync blocks
      // but we still want the keystroke handler to return cleanly.
      setImmediate(() => {
        const edited = props.handler.editInExternalEditor(props.request);
        if (edited !== null) {
          props.handler.decideActive('edit', edited);
        }
        // If null (user closed editor without saving) we leave the
        // request pending so the user can re-press a / s / e.
      });
      return;
    }
    if (props.pendingCount >= 3) {
      if (input === 'A') {
        props.handler.bulkDecide('apply');
        return;
      }
      if (input === 'R') {
        props.handler.bulkDecide('reject');
        return;
      }
    }
  });

  const rows = renderUnifiedDiff(props.request.current, props.request.proposed);
  const bulkAvailable = props.pendingCount >= 3;

  const headerLabel =
    props.request.kind === 'create'
      ? 'create'
      : props.request.kind === 'overwrite'
        ? 'overwrite'
        : 'patch';

  return h(
    Box,
    {
      borderStyle: 'round',
      borderColor: 'yellow',
      flexDirection: 'column',
      paddingX: 2,
      paddingY: 1,
      width: 96,
      marginTop: 1,
    },
    h(
      Box,
      { justifyContent: 'space-between' },
      h(
        Box,
        null,
        h(Text, { color: 'yellow', bold: true }, '◇ '),
        h(Text, { color: 'white', bold: true }, headerLabel),
        h(Text, { dimColor: true }, '  '),
        h(Text, { color: 'gray' }, props.request.path)
      ),
      props.pendingCount > 1 &&
        h(Text, { dimColor: true }, `${props.pendingCount} pending`)
    ),
    props.request.reason &&
      h(
        Box,
        { marginTop: 1 },
        h(Text, { dimColor: true, italic: true }, props.request.reason)
      ),
    h(
      Box,
      { marginTop: 1, flexDirection: 'column' },
      ...rows.map((row, i) =>
        h(Text, { key: i, color: row.color }, row.text)
      )
    ),
    h(
      Box,
      { marginTop: 1 },
      h(
        Text,
        { color: 'gray' },
        h(
          Fragment,
          null,
          h(Text, { bold: true, color: 'white' }, 'a'),
          ' apply  ',
          h(Text, { bold: true, color: 'white' }, 's'),
          ' skip  ',
          h(Text, { bold: true, color: 'white' }, 'e'),
          ' edit'
        )
      ),
      bulkAvailable &&
        h(
          Text,
          { color: 'gray' },
          '   ',
          h(Text, { bold: true, color: 'white' }, 'A'),
          ' apply all  ',
          h(Text, { bold: true, color: 'white' }, 'R'),
          ' reject all'
        )
    )
  );
}
