import { createCliArchitecture, type ArchitectureGraphLike } from './cli-architecture';
import { loadMain } from './main-modules';

/**
 * Whether the project's architecture rules are in effect, for `vellum doctor`.
 *
 * `.vellum/architecture.yaml` rides in the repository and both write tools
 * read it before they propose a diff. A project that declares none and a file
 * that failed to parse both leave the rule set empty — the loader's own
 * comment calls the second "ALL SWITCHED OFF by a typo, with the agent
 * writing on regardless", and the one channel that says which is a broadcast
 * the desktop consumes in `WorkspaceSignalsListener`. A terminal had no
 * listener and no line.
 */

export interface CliArchSummary {
  /** Whether a validator could be built here at all. */
  available: boolean;
  /** How many rules the folder declares. */
  ruleCount: number;
  /** Why the rules are not in effect, or null when they simply are not declared. */
  failure: string | null;
}

/**
 * Read the rules for `workspace`.
 *
 * It builds its own dependency graph rather than borrowing a session's: the
 * validator REQUIRES one, and doctor runs before any agent exists. The graph
 * is left unbuilt — `validateProposed` is never called here, and the rules
 * are read off the file.
 */
export async function probeArchitecture(
  workspace: string,
  create: typeof createCliArchitecture = createCliArchitecture
): Promise<CliArchSummary> {
  try {
    const parserMod = await loadMain('dependency-graph/parser.ts');
    const storeMod = await loadMain('dependency-graph/store.ts');
    const wsMod = await loadMain('workspace/service.ts');

    const stubWindow = {
      isDestroyed: () => true,
      webContents: { send: () => {} },
      on: () => stubWindow,
    } as unknown;

    const ws = new wsMod.WorkspaceService();
    ws.setRoot(workspace);
    const parser = new parserMod.DependencyGraphParser(ws);
    const graph = new storeMod.DependencyGraphStore(parser, stubWindow) as ArchitectureGraphLike;

    const arch = await create(ws, graph, stubWindow);
    // A null here is the MODULES, not the graph — the graph is right above.
    if (!arch) {
      return { available: false, ruleCount: 0, failure: 'architecture/loader.ts could not be loaded' };
    }

    try {
      arch.setWorkspace(workspace);
      // `setWorkspace` kicks the read off without awaiting it — right for a
      // session, wrong for a report that prints and exits, so this waits for
      // the same load rather than racing it.
      await arch.load();
      return { available: true, ruleCount: arch.ruleCount(), failure: arch.lastError() };
    } finally {
      // It also opened a chokidar watch on the rules file. Doctor prints and
      // exits, and a watch is a handle like any other.
      arch.dispose();
    }
  } catch (err) {
    return {
      available: false,
      ruleCount: 0,
      failure: err instanceof Error ? err.message : String(err),
    };
  }
}
