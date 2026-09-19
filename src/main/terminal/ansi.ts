/**
 * One ANSI stripper for the main process.
 *
 * There were three, and they were not the same: the terminal manager's took
 * CSI (including private `?` parameters), OSC titles and bare CRs, while
 * `verify/runner`'s took `\x1b[0-9;]*[a-zA-Z]` only — so a spinner's
 * `\x1b[?25l` and a pty's `\x1b]0;title\x07` survived it. The build watcher
 * had none at all, which is why nothing it watched ever matched: its input is
 * terminal output, and a program writing to a TTY colours it.
 *
 * Terminal bytes are for a terminal. Anything that MATCHES on that output —
 * a pattern, a model reading a tool result, a toast — wants the text.
 */

/** Strip CSI sequences, OSC titles and bare CRs. */
export function stripAnsi(s: string): string {
  return (
    s
      // eslint-disable-next-line no-control-regex
      .replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')
      // eslint-disable-next-line no-control-regex
      .replace(/\x1b\][^\x07]*(\x07|\x1b\\)/g, '')
      .replace(/\r/g, '')
  );
}
