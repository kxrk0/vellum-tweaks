/**
 * serve — `vellum serve` starts the standalone ApiServer. Phase 5
 * implementation. Phase 0 ships a placeholder so the dispatcher
 * surface is complete.
 */

import type { ServeOptions } from '../types';

export async function runServe(_opts: ServeOptions): Promise<void> {
  process.stderr.write('vellum serve — Phase 5 (not yet wired).\n');
  process.exit(0);
}
