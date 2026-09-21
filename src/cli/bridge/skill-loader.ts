/**
 * skill-loader — headless `SkillLoader` boot for the CLI, for `vellum doctor`.
 *
 * Doctor reports MCP, plugins and keys and said nothing at all about skills —
 * the subsystem whose failures this loop has spent three ticks on, every one
 * of them SILENT: a loader that was built and never bound answers `[]` for the
 * project's own skills, and the workspace-trust gate leaves a repository's
 * skills inert with the notice reaching only a model mid-turn.
 *
 * A user whose project skills do nothing has had nowhere to look. This is that
 * place, and it answers the question they actually ask — "why is my project's
 * `.vellum/skills` doing nothing" — rather than printing a number.
 *
 * `setWorkspace` is not decoration: `loadWorkspace()` answers `[]` until it is
 * called, which is the exact bug `vellum chat` shipped with until 2026-09-20.
 * A doctor that forgot it would report every project as having no skills.
 */

import { loadMain } from './main-modules';

export interface CliSkillSummary {
  builtIn: number;
  user: number;
  /** Skills that ship in the opened repository. */
  workspace: number;
  /** Whether those may run their own shell — the trust gate's answer. */
  workspaceTrusted: boolean;
  /** Why nothing was measured, or null when it was. */
  failure: string | null;
}

export async function loadSkillsHeadless(workspace: string): Promise<CliSkillSummary> {
  try {
    const skillMod = await loadMain('skills/loader.ts');
    const trustMod = await loadMain('core/workspace-trust.ts');

    const stubWindow = {
      isDestroyed: () => true,
      webContents: { send: () => {} },
      on: () => stubWindow,
    } as unknown;

    const loader = new skillMod.SkillLoader(stubWindow);
    loader.setWorkspace(workspace);
    const all = (await loader.loadAll()) as Array<{ source: string }>;

    const count = (source: string): number => all.filter((s) => s.source === source).length;
    return {
      builtIn: count('built-in'),
      user: count('user'),
      workspace: count('workspace'),
      workspaceTrusted: trustMod.isWorkspaceTrusted(workspace) === true,
      failure: null,
    };
  } catch (err) {
    return {
      builtIn: 0,
      user: 0,
      workspace: 0,
      workspaceTrusted: false,
      failure: err instanceof Error ? err.message : String(err),
    };
  }
}
