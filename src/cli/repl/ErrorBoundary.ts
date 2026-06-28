import {
  Component,
  createElement as h,
  type ErrorInfo,
  type ReactElement,
  type ReactNode,
} from 'react';
import { Box, Text } from 'ink';

interface State {
  error: Error | null;
  info: ErrorInfo | null;
}

/**
 * ErrorBoundary — last line of defence around the App tree. React's
 * class-component error boundary protocol still applies in Ink, so a
 * functional equivalent isn't possible. Render-time / lifecycle
 * exceptions inside any descendant get caught here and we paint a
 * red "UI crashed" panel instead of killing the whole REPL.
 *
 * SIGINT still works after a crash — the panel tells the user how to
 * exit cleanly so we don't leave the terminal in raw mode.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { error: null, info: null };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    this.setState({ error, info });
    // Surface to stderr too so the crash leaves a trace beyond the
    // ephemeral Ink frame.
    process.stderr.write(
      `\n[vellum] UI crashed: ${error.message}\n${info.componentStack ?? ''}\n`
    );
  }

  override render(): ReactElement | ReactNode {
    if (!this.state.error) return this.props.children;
    return h(
      Box,
      {
        borderStyle: 'round',
        borderColor: 'red',
        flexDirection: 'column',
        paddingX: 2,
        paddingY: 1,
        marginTop: 1,
        width: 84,
      },
      h(Text, { color: 'red', bold: true }, '✗ UI crashed'),
      h(Text, null, this.state.error.message),
      h(Text, { dimColor: true, italic: true }, '(full trace on stderr)'),
      h(Text, { dimColor: true }, ''),
      h(Text, { dimColor: true }, 'Press Ctrl+C to exit, then re-launch.')
    );
  }
}
