import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadMain } from '../bridge/main-modules';
import { cliTools } from '../bridge/cli-tools';
import type { ServedFleet } from '../../main/api-server/fleet-routes';
import type { ServedSentinel } from '../../main/api-server/sentinel-routes';
import type { TaskCheck } from '@shared/types';

/**
 * The fleet `vellum serve` runs: the desktop's `BackgroundManager`, on this
 * machine, so a task sent here keeps going with the laptop that sent it shut.
 *
 * Two things differ from the desktop and both are deliberate:
 *
 *   window   There is none. The stand-in reports itself destroyed, so the
 *            manager's broadcasts and notifications are skipped, and the
 *            untrusted-setup question gets the electron stub's answer —
 *            Cancel — which is the only honest one with nobody here.
 *            `vellum trust add` is how a runner's folder is trusted.
 *
 *   tools    A task's mode is filtered through `cliTools`, the one list of
 *            what a terminal can run. Without it a task would be offered the
 *            desktop's browser tools, which throw under the stub.
 *
 * A finished task is checked the desktop's way — `VerificationRunner.checkIn`
 * in its worktree, the same auto stages and targeted tests — run through this
 * host's shell. The verify settings are the CLI's own
 * (`~/.vellum/cli/verify-config.json`); with none, the defaults apply.
 *
 * The sentinel rides on the same manager (`sentinel/served.ts`): its patrol
 * runs here, on the machine that stays on, and its memory is
 * `~/.vellum/cli/sentinel.json`.
 */
export async function createServeFleet(
  agentDeps: () => Record<string, unknown>,
  git: unknown
): Promise<{ fleet: ServedFleet; sentinel: ServedSentinel; abortAll(): void }> {
  const managerMod = await loadMain('background/manager.ts');
  const servedMod = await loadMain('background/served-fleet.ts');
  const sentinelMod = await loadMain('sentinel/served.ts');
  const registry = await loadMain('tools/registry.ts');
  const verifyMod = await loadMain('verify/runner.ts');
  const targetedMod = await loadMain('verify/targeted.ts');
  const headlessWindow = { isDestroyed: () => true, webContents: { send: () => {} } };
  const deps = agentDeps();

  const verify = new verifyMod.VerificationRunner(deps.workspace, headlessWindow, deps.terminal);
  await verify.loadConfig();
  const graph = deps.dependencyGraph as { dependents(p: string): string[] } | undefined;
  const checker = (worktree: string, touched: string[]): Promise<TaskCheck> =>
    verify.checkIn(
      worktree,
      touched,
      graph
        ? targetedMod.findTargetedTests(touched, {
            dependents: (p: string) => graph.dependents(p),
            fileExists: (p: string) => existsSync(path.join(worktree, p)),
          })
        : []
    );

  const manager = new managerMod.BackgroundManager(
    headlessWindow,
    git,
    agentDeps,
    checker,
    (mode: unknown) => cliTools(registry.toolsForMode(mode), { sessions: true })
  );
  const workspace = deps.workspace as { getRoot(): string | null };
  const served = sentinelMod.serveSentinel(manager, workspace.getRoot(), path.join(os.homedir(), '.vellum', 'cli', 'sentinel.json')) as {
    sentinel: ServedSentinel;
    stop(): void;
  };
  return {
    fleet: servedMod.servedFleet(manager, () => workspace.getRoot()) as ServedFleet,
    sentinel: served.sentinel,
    abortAll: () => {
      served.stop();
      manager.abortAll();
    },
  };
}
