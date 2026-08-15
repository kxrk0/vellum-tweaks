/**
 * The files a task is actually about.
 *
 * The system prompt carried repo-wide orientation on every turn — the file
 * map, the churn list, the structural centre. Those are useful to a task that
 * has not found its footing; once the agent has read and edited its way into
 * a corner of the codebase, they are noise competing with the thing it is
 * working on, and on a smaller model that noise costs accuracy.
 *
 * The working set is the model's own trail: what it touched, newest first,
 * annotated with what imports each file so a change's blast radius is visible
 * without another graph query.
 */

/** Files listed at once — beyond this the section stops being a summary. */
export const MAX_WORKING_SET = 12;
/** Dependents named per file before the rest are counted. */
const MAX_DEPENDENTS = 3;

export interface WorkingSetDeps {
  /** Repo-relative importers of a repo-relative path. */
  dependents(relPath: string): string[];
}

/**
 * @param touched newest-last list of repo-relative paths the turn touched
 *   (reads and writes both — reading a file is how a task declares interest).
 */
export function buildWorkingSet(touched: readonly string[], deps: WorkingSetDeps): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  // Newest first: the file the agent is on right now leads the list.
  for (let i = touched.length - 1; i >= 0; i--) {
    const p = touched[i]!;
    if (!p || seen.has(p)) continue;
    seen.add(p);
    ordered.push(p);
    if (ordered.length >= MAX_WORKING_SET) break;
  }

  return ordered.map((path) => {
    let importers: string[] = [];
    try {
      importers = deps.dependents(path);
    } catch {
      importers = []; // the graph is an optimisation, never a dependency
    }
    if (importers.length === 0) return path;
    const named = importers.slice(0, MAX_DEPENDENTS).join(', ');
    const rest = importers.length - MAX_DEPENDENTS;
    return `${path} ← ${named}${rest > 0 ? ` +${rest} more` : ''}`;
  });
}
