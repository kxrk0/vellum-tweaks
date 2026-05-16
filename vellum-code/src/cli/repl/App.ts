import { createElement as h, useEffect, useMemo, useState, Fragment } from 'react';
import { Box, Static, Text, useApp } from 'ink';
import { WelcomeBox } from './WelcomeBox';
import { Prompt } from './Prompt';
import { Hint } from './Hint';

export interface AppProps {
  version: string;
  workspace: string;
  provider?: string | undefined;
  model?: string | undefined;
  org?: string | undefined;
  whatsNew?: string[] | undefined;
}

type Turn =
  | { kind: 'welcome' }
  | { kind: 'user'; id: string; text: string }
  | { kind: 'assistant'; id: string; text: string };

/**
 * App — root Ink component. Layout (top → bottom):
 *
 *   [Static stream]  ← welcome card + completed turns (append-only)
 *   [Prompt]         ← live input
 *   [Hint]           ← status row
 *
 * Static flushes items to stdout once and never re-renders them, which
 * mimics terminal scrollback. Live regions (Prompt, Hint) sit below
 * and redraw on each state change.
 *
 * Phase 1: Enter echoes the typed text back as an assistant turn —
 * Phase 2 swaps the echo for an Agent.sendMessage() bridge.
 */
export function App(props: AppProps) {
  const { exit } = useApp();
  const [turns, setTurns] = useState<Turn[]>([{ kind: 'welcome' }]);
  const [busy] = useState(false);
  const [confirmExit, setConfirmExit] = useState(false);

  useEffect(() => {
    function onSigint(): void {
      if (confirmExit) {
        exit();
        process.exit(0);
        return;
      }
      setConfirmExit(true);
      setTimeout(() => setConfirmExit(false), 1500);
    }
    process.on('SIGINT', onSigint);
    return () => {
      process.off('SIGINT', onSigint);
    };
  }, [confirmExit, exit]);

  function handleSubmit(text: string): void {
    const now = Date.now();
    setTurns((prev) => [
      ...prev,
      { kind: 'user', id: `u-${now}`, text },
      {
        kind: 'assistant',
        id: `a-${now}`,
        text: '(Phase 1 echo — agent loop will land in Phase 2)',
      },
    ]);
  }

  const items = useMemo(() => turns, [turns]);

  const modelShort = useMemo(() => {
    if (!props.model) return 'no-model';
    if (props.model.length <= 28) return props.model;
    return props.model.slice(0, 14) + '…' + props.model.slice(-12);
  }, [props.model]);

  function renderTurn(itemUnknown: unknown, _i: number) {
    const item = itemUnknown as Turn;
    if (item.kind === 'welcome') {
      return h(WelcomeBox, {
        key: 'welcome',
        version: props.version,
        workspace: props.workspace,
        provider: props.provider,
        model: props.model,
        org: props.org,
        whatsNew: props.whatsNew,
      });
    }
    if (item.kind === 'user') {
      return h(
        Box,
        { key: item.id, paddingX: 1, marginTop: 1 },
        h(Text, { color: 'white' }, '› '),
        h(Text, null, item.text)
      );
    }
    return h(
      Box,
      { key: item.id, flexDirection: 'column', paddingX: 1, marginTop: 1 },
      h(Text, { dimColor: true }, 'vellum'),
      h(Text, null, item.text)
    );
  }

  return h(
    Fragment,
    null,
    h(Static, { items, children: renderTurn }),
    h(
      Box,
      { marginTop: 1, flexDirection: 'column' },
      h(Prompt, { busy, onSubmit: handleSubmit }),
      h(Hint, { permissionMode: 'ask', modelShort, busy }),
      confirmExit &&
        h(
          Box,
          { paddingX: 1 },
          h(Text, { color: 'yellow' }, 'Press Ctrl+C again to exit')
        )
    )
  );
}
