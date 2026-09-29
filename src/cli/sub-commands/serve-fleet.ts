import { loadMain } from '../bridge/main-modules';
import { cliTools } from '../bridge/cli-tools';
import type { ServedFleet } from '../../main/api-server/fleet-routes';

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
 * No `TaskChecker`: the verify runner lives in the desktop's IPC layer, so a
 * runner's rows claim no check; the brief's `done:` lines still run.
 */
export async function createServeFleet(
  agentDeps: () => Record<string, unknown>,
  git: unknown
): Promise<{ fleet: ServedFleet; abortAll(): void }> {
  const managerMod = await loadMain('background/manager.ts');
  const servedMod = await loadMain('background/served-fleet.ts');
  const registry = await loadMain('tools/registry.ts');
  const headlessWindow = { isDestroyed: () => true, webContents: { send: () => {} } };
  const manager = new managerMod.BackgroundManager(
    headlessWindow,
    git,
    agentDeps,
    undefined,
    (mode: unknown) => cliTools(registry.toolsForMode(mode), { sessions: true })
  );
  const workspace = agentDeps().workspace as { getRoot(): string | null };
  return {
    fleet: servedMod.servedFleet(manager, () => workspace.getRoot()) as ServedFleet,
    abortAll: () => manager.abortAll(),
  };
}
