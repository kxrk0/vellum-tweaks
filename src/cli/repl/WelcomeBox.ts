import { createElement as h, type ReactElement } from 'react';
import { Box, Text } from 'ink';
import os from 'node:os';
import { MascotLogo } from './MascotLogo';
import { preferredBorderStyle, preferredCardWidth } from '../themes';

interface WelcomeBoxProps {
  version: string;
  workspace: string;
  provider?: string | undefined;
  model?: string | undefined;
  org?: string | undefined;
  whatsNew?: string[] | undefined;
  /** Optional one-liner about loaded MCP servers / plugins. */
  subsystems?: string | undefined;
  /** Active chat session id (short prefix when present). */
  chatId?: string | undefined;
  /**
   * The window this session actually has, from the same fold the compactor
   * divides by. Undefined before a bridge exists, and then the clause is
   * omitted — the line used to read `(1M context)` as a hard-coded literal
   * for every provider and every model, including a 131k one.
   */
  contextWindow?: number | undefined;
}

/** `1M`, `200k`, `131k` — a window as a reader says it. */
function windowLabel(tokens: number): string {
  if (tokens >= 1_000_000) return `${Math.round(tokens / 1_000_000)}M`;
  return `${Math.round(tokens / 1000)}k`;
}

const TIPS = [
  '/help            list all commands',
  '@<file>          attach a workspace file',
  '/scope <text>    pin context for chat',
  'Ctrl+C twice     exit',
];

function shortenPath(p: string): string {
  const home = os.homedir();
  let display = p;
  if (home && p.startsWith(home)) {
    display = '~' + p.slice(home.length);
  }
  if (display.length > 48) {
    display = '…' + display.slice(display.length - 47);
  }
  return display.replace(/\\/g, '/');
}

/**
 * WelcomeBox — bordered two-column card shown above the prompt on a
 * fresh launch. Matches the Claude Code reference layout (rounded
 * border, brand identity on the left, getting-started hints + recent
 * release notes on the right) but uses the Vellum charcoal+white
 * palette instead of Claude Code's orange.
 */
export function WelcomeBox(props: WelcomeBoxProps): ReactElement {
  const userLabel = os.userInfo().username || 'human';
  const providerLine =
    props.provider && props.model ? `${props.provider} · ${props.model}` : '(no model configured)';
  const orgLine = props.org ?? 'Vellum Free';
  const whatsNew =
    props.whatsNew && props.whatsNew.length > 0 ? props.whatsNew : ['(fresh install)'];

  const leftColumn = h(
    Box,
    { flexDirection: 'column', width: 32, marginRight: 3 },
    h(MascotLogo, null),
    h(
      Box,
      { marginTop: 1, flexDirection: 'column' },
      h(Text, { color: 'white', bold: true }, `Welcome back, ${userLabel}!`),
      h(
        Text,
        { color: 'gray' },
        `Vellum Code v${props.version} `,
        props.contextWindow
          ? h(Text, { dimColor: true }, `(${windowLabel(props.contextWindow)} context)`)
          : null
      ),
      h(
        Box,
        { marginTop: 1, flexDirection: 'column' },
        h(
          Text,
          { color: 'gray' },
          h(Text, { dimColor: true }, 'model '),
          providerLine
        ),
        h(
          Text,
          { color: 'gray' },
          h(Text, { dimColor: true }, 'plan  '),
          orgLine
        ),
        h(
          Text,
          { color: 'gray' },
          h(Text, { dimColor: true }, 'cwd   '),
          shortenPath(props.workspace)
        ),
        props.chatId &&
          h(
            Text,
            { color: 'gray' },
            h(Text, { dimColor: true }, 'chat  '),
            props.chatId.slice(0, 8)
          )
      )
    )
  );

  const rightColumn = h(
    Box,
    { flexDirection: 'column', flexGrow: 1 },
    h(Text, { color: 'white', bold: true }, 'Tips for getting started'),
    ...TIPS.map((tip) =>
      h(
        Text,
        { key: tip, color: 'gray' },
        '  ',
        h(Text, { dimColor: true }, '·'),
        ' ',
        tip
      )
    ),
    h(
      Box,
      { marginTop: 1, flexDirection: 'column' },
      h(Text, { color: 'white', bold: true }, "What's new"),
      ...whatsNew.map((line, i) =>
        h(
          Text,
          { key: i, color: 'gray' },
          '  ',
          h(Text, { dimColor: true }, '·'),
          ' ',
          line
        )
      )
    ),
    props.subsystems &&
      h(
        Box,
        { marginTop: 1 },
        h(Text, { dimColor: true }, props.subsystems)
      )
  );

  return h(
    Box,
    {
      borderStyle: preferredBorderStyle(),
      borderColor: 'gray',
      paddingX: 2,
      paddingY: 1,
      flexDirection: 'row',
      width: preferredCardWidth(),
    },
    leftColumn,
    rightColumn
  );
}
