import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { ArchitectureLoader } from '../architecture/loader';
import type { ArchitectureValidator } from '../architecture/validator';
import type { ArchitectureConfig, ArchRuleViolation } from '@shared/types';

/**
 * Register IPC handlers for the architecture rules engine.
 *
 * The `Changed` broadcast is emitted directly from ArchitectureLoader's
 * file watcher and on save — no handler registered here for it.
 */
export function registerArchitectureHandlers(
  loader: ArchitectureLoader,
  validator: ArchitectureValidator
): void {
  ipcMain.handle(
    IPC.Architecture.GetConfig,
    (): import('@shared/types').ArchitectureLoaded => ({
      config: loader.current(),
      // Without this the caller cannot tell "no rules declared" from "the
      // file did not parse, so every rule is off".
      error: loader.lastError()
    })
  );

  ipcMain.handle(
    IPC.Architecture.SetConfig,
    async (_e, config: ArchitectureConfig) => {
      await loader.save(config);
    }
  );

  ipcMain.handle(
    IPC.Architecture.Validate,
    async (_e, paths?: string[]): Promise<ArchRuleViolation[]> => {
      let violations: ArchRuleViolation[];
      if (paths && paths.length > 0) {
        const results = await Promise.all(
          paths.map((p) => validator.validateFile(p))
        );
        violations = results.flat();
      } else {
        violations = await validator.validateAll();
      }
      return violations;
    }
  );
}
