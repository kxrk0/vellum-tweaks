import { createElement as h, Fragment, type ReactElement } from 'react';
import { Box, Text, useInput } from 'ink';
import type { ApprovalHandler } from '../bridge/approval-handler';
import type { ToolApprovalRequest } from '@shared/types';

interface ApprovalPromptProps {
  request: ToolApprovalRequest;
  pendingCount: number;
  handler: ApprovalHandler;
}

/** Longest command echoed back in full; past this it is cut. */
const MAX_SUMMARY_CHARS = 300;

/**
 * ApprovalPrompt — the panel that asks before a catastrophe-class command.
 *
 * `classifyDanger` is deliberately narrow: `rm -rf`, a disk write, a fork
 * bomb, a pipe from the network into a shell. It fires even in
 * bypass-permissions mode, on the grounds that the user opted out of routine
 * prompts and not out of a seatbelt — so when this panel appears, it is the
 * only thing standing between the model and the tree.
 *
 * That is why it reads nothing like `DiffPrompt`:
 *
 *   y        run it
 *   n / Esc  refuse, and tell the model why
 *
 * **Enter is not a yes.** The write prompt takes Enter as apply, which is
 * right for a diff the user has just read; here the same reflex would
 * approve a delete that is about to be regretted. An unrecognised key does
 * nothing at all rather than falling to a default, because the safe default
 * and the convenient one are opposites in this panel.
 *
 * There is no "allow all" either. The gate only fires for the narrow class,
 * so draining the queue would disarm exactly what just fired — and the
 * handler does not offer one.
 */
export function ApprovalPrompt(props: ApprovalPromptProps): ReactElement {
  useInput((input, key) => {
    if (input === 'y' || input === 'Y') {
      props.handler.decideActive('allow');
      return;
    }
    if (input === 'n' || input === 'N' || key.escape) {
      props.handler.decideActive('deny');
    }
  });

  const { request, pendingCount } = props;
  const summary =
    request.summary.length > MAX_SUMMARY_CHARS
      ? `${request.summary.slice(0, MAX_SUMMARY_CHARS)}…`
      : request.summary;

  return h(
    Box,
    { flexDirection: 'column', borderStyle: 'round', borderColor: 'red', paddingX: 1 },
    h(
      Text,
      { color: 'red', bold: true },
      `Permission needed — ${request.toolName}`,
      pendingCount > 1 ? h(Text, { color: 'gray' }, `  (+${pendingCount - 1} waiting)`) : null
    ),
    h(Text, null, summary),
    request.destructive ? h(Text, { color: 'yellow' }, 'This tool declares itself destructive.') : null,
    request.reason ? h(Text, { color: 'yellow' }, request.reason) : null,
    h(Fragment, null, h(Text, { color: 'gray' }, 'y run it    n / Esc refuse'))
  );
}
