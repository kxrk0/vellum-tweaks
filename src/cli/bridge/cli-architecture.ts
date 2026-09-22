import { loadMain } from './main-modules';

/**
 * `.vellum/architecture.yaml` in a terminal, where it did nothing.
 *
 * The file travels in the repository — layers, forbidden and required
 * imports, naming — and both write tools read `ctx.architectureValidator`
 * before they propose a diff. An absent one is not "no rules declared": it
 * removes the check. `write_to_file` and `replace_in_file` each compute
 * `violations` only when it is there, and the note built from them is the
 * ONLY way the model hears that a write breaks the project's own layering.
 * The desktop also puts them in the diff overlay; a tool result is all a
 * terminal has.
 *
 * `architectureValidator` was set in exactly one place, `ipc/chat.ts`, while
 * `src/cli` already builds every part this needs. One composition, the shape
 * `skillLoader`, `sessions`, `secrets` and `lsp` each turned out to be.
 *
 * Cheap when there is no file: `validateProposed` returns on
 * `config.rules.length === 0` before it looks at anything.
 */

/** The dependency graph the import rules are evaluated against. */
export interface ArchitectureGraphLike {
  dependents(rel: string, transitive?: boolean): string[];
}

export interface CliArchitecture {
  /** What `AgentDeps.architectureValidator` is handed. */
  validator: unknown;
  /** Re-read the rules for a folder — `/workspace` is a rebind here too. */
  setWorkspace(root: string | null): void;
  /** Why the rules are not in effect, or null when they simply are not declared. */
  lastError(): string | null;
  /** How many rules the open folder declares. */
  ruleCount(): number;
  /** Wait for the read `setWorkspace` starts — a report cannot race it. */
  load(): Promise<void>;
  /**
   * Close the chokidar watch on the rules file.
   *
   * `setWorkspace` opens one, and the LAST one has nobody to close it:
   * measured as three `EPERM: operation not permitted, watch` unhandled
   * errors the moment a test removed the folder underneath it, which is a
   * handle a command that exits would hold open just the same.
   */
  dispose(): void;
}

/**
 * Build the loader and the validator, or null when either cannot be had.
 *
 * The graph is REQUIRED by `ArchitectureValidator`, so a host without one
 * gets no validator rather than a validator that throws on the first import
 * rule — and the two states are different: this returns null, which every
 * caller spreads away, so the tools see the absence they already handle.
 */
export async function createCliArchitecture(
  workspace: unknown,
  graph: ArchitectureGraphLike | null,
  mainWindow: unknown
): Promise<CliArchitecture | null> {
  if (!graph) return null;
  try {
    const loaderMod = await loadMain('architecture/loader.ts');
    const validatorMod = await loadMain('architecture/validator.ts');
    const loader = new loaderMod.ArchitectureLoader(mainWindow) as {
      setWorkspace(root: string | null): void;
      dispose(): void;
      lastError(): string | null;
      current(): { rules: unknown[] };
      load(): Promise<{ rules: unknown[] }>;
    };
    const validator = new validatorMod.ArchitectureValidator(loader, workspace, graph);
    return {
      validator,
      setWorkspace: (root) => loader.setWorkspace(root),
      lastError: () => loader.lastError(),
      ruleCount: () => loader.current().rules.length,
      load: async () => {
        await loader.load();
      },
      dispose: () => loader.dispose(),
    };
  } catch {
    return null;
  }
}
