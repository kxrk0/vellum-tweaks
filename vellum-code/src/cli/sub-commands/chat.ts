/**
 * chat — interactive Ink TUI. Phase 1+ implementation lives in
 * `src/cli/repl/App.tsx`; this file is the boot stub the router
 * delegates to. In Phase 0 it surfaces a "coming soon" message so
 * the dispatcher is wired end-to-end before the REPL is built.
 */

import type { ChatOptions } from '../types';

export async function runChat(_opts: ChatOptions): Promise<void> {
  process.stderr.write(
    [
      'vellum chat — interactive REPL is being built.',
      'For now, use:',
      '  vellum task <prompt> --provider <id> --model <id>',
      '',
    ].join('\n')
  );
  process.exit(0);
}
