/**
 * `FileChanged` — the hook event for "somebody else touched a file".
 *
 * It was the last of the four events `HookEvent` declares and `HooksTab`
 * offers with nothing firing them, and the only one CLAUDE.md called a DESIGN
 * problem rather than plumbing: "the file watcher fires on the AGENT's own
 * writes, so a naive producer would run a user's hook once per write during a
 * build". That is exactly right, and the decision it needs was already made
 * one file over.
 *
 * `FileStateTracker.contentDiffersFromLastRead` exists for this question and
 * says so in its own doc — the write gate uses it because a flag set by the
 * watcher "a debounce after `recordRead` cleared it" would refuse a second
 * write to a file the agent itself had just written. The rule falls out of
 * that: after the agent writes, the tracker's snapshot IS the new bytes, so
 * the disk agrees with it and the change is OURS; after anybody else writes,
 * they differ. A comparison, not a heuristic.
 *
 * `FileStateWatcher` supplies the rest for free. It fires only for paths the
 * agent has actually READ — a file it has never opened is not something it
 * can have an opinion about — debounced at 150ms because an editor emits
 * three to five events per save, with dotfiles, `node_modules`, `.git`, `out`
 * and `release` excluded as high-frequency noise.
 *
 * So the useful reading of this event is not "a file changed" but "a file the
 * agent is working from changed under it, and not because of the agent": a
 * teammate's edit, a `git checkout`, a formatter, a build writing into a
 * source tree. That is a thing worth running an automation for.
 */

/** What this needs of the watcher: to be told a tracked path moved. */
export interface WatchedPaths {
  onChange(cb: (absPath: string) => void): () => void;
}

/** What this needs of the tracker: whether the disk still matches our copy. */
export interface ContentComparer {
  contentDiffersFromLastRead(filePath: string, currentContent: string): boolean;
}

/** What this needs of a hook manager: to be able to announce. */
export interface FileChangeTarget {
  fire(event: 'FileChanged', payload: Record<string, unknown>): Promise<unknown>;
}

export interface ForeignChangeDeps {
  watcher: WatchedPaths;
  tracker: ContentComparer;
  hooks: FileChangeTarget;
  /** Workspace root, so the payload can name a path the way a user thinks of it. */
  root: string | null;
  /** Injected so this is testable without a disk; `fs.readFile` in production. */
  readFile: (absPath: string) => Promise<string>;
}

/** Workspace-relative, forward slashes — the form a matcher is written in. */
function relativeTo(root: string | null, absPath: string): string {
  if (!root) return absPath.split('\\').join('/');
  const a = absPath.split('\\').join('/');
  const r = root.split('\\').join('/').replace(/\/$/, '');
  return a.startsWith(`${r}/`) ? a.slice(r.length + 1) : a;
}

/**
 * Announce changes the agent did not make. Returns the unsubscribe.
 *
 * The payload carries WHERE and WHAT KIND, never the bytes: it is serialised
 * to the stdin of a user's shell command, the file is the user's own code,
 * and a hook that wants the content can read the path it was given.
 */
export function announceForeignChanges(deps: ForeignChangeDeps): () => void {
  const { watcher, tracker, hooks, root, readFile } = deps;
  return watcher.onChange((absPath) => {
    void (async (): Promise<void> => {
      let change: 'modified' | 'deleted';
      try {
        const current = await readFile(absPath);
        // Equal bytes mean the agent's own write, or a save that changed
        // nothing. Neither is somebody else touching the file.
        if (!tracker.contentDiffersFromLastRead(absPath, current)) return;
        change = 'modified';
      } catch {
        // Unreadable is not a reason to stay quiet: the ordinary cause is
        // that the file is gone, which is the strongest form of the change
        // this event is about.
        change = 'deleted';
      }
      await hooks.fire('FileChanged', {
        name: relativeTo(root, absPath),
        path: absPath,
        root,
        change,
      });
    })().catch(() => {
      /* a user's automation failing is not the watcher's problem */
    });
  });
}
