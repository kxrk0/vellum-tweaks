/**
 * `CwdChanged`, the hook event that fires when the agent's folder moves.
 *
 * `HookEvent` declares twenty-one events and `HooksTab` offers every one of
 * them in its dropdown. Four had no producer anywhere in the app, so a user
 * who picked one of those wrote an automation that silently never ran — the
 * shape `WatcherToast` had, and `SubagentStart`, `TaskCreated`,
 * `PermissionRequest`, `PostToolBatch` and `WorktreeCreate` were each answered
 * in turn. This is the fifth answer.
 *
 * It is a SUBSCRIBER rather than a line in `main/index.ts`'s `setRoot`
 * override, and the difference is three facts about the override:
 *
 *  - it patches `setRoot` and NOT `clearRoot`, so a project-less chat
 *    detaching from a repository is a root change it never sees, while
 *    `emitRootChanged` reports both;
 *  - it re-binds every subsystem unconditionally, where `setRoot` emits only
 *    when the root really moved — so a line in the override would fire this on
 *    a re-set to the folder already open;
 *  - it is a monkey-patch. `WorkspaceService.onRootChanged` is the mechanism
 *    the service itself publishes, and until this it had no subscriber
 *    anywhere in main: a Set that was never added to and a loop over nothing.
 *
 * The CLI has no such emitter — `AgentBridge.setWorkspaceRoot` is a plain
 * function — so it fires the same event inline, after its own rebind, which is
 * the order this file enforces for the desktop.
 */

/** What this needs of a workspace: to be told when the root moves. */
export interface RootSource {
  onRootChanged(cb: (root: string | null) => void): () => void;
}

/** What this needs of a hook manager: to be re-aimed, and to fire. */
export interface CwdHookTarget {
  setWorkspace(root: string | null): void;
  fire(event: 'CwdChanged', payload: Record<string, unknown>): Promise<unknown>;
}

/**
 * Announce every root change to the hook manager. Returns the unsubscribe.
 *
 * `name` carries the new root because `HookManager.matches` probes `name`
 * first and regex-tests it, so a hook scoped to one project is written the way
 * a tool matcher is. `previous` is the folder left behind — the one fact a
 * "leaving this repo" automation cannot reconstruct on its own.
 */
export function announceCwdChanges(workspace: RootSource, hooks: CwdHookTarget): () => void {
  let previous: string | null = null;
  return workspace.onRootChanged((root) => {
    const from = previous;
    previous = root;
    // Bind first. This listener runs INSIDE setRoot, above the override's own
    // `hookManager.setWorkspace`, and a hook's command defaults to the
    // manager's root — so firing first would run it in the folder the user
    // just left. It is also the only rebind `clearRoot` gets.
    hooks.setWorkspace(root);
    void Promise.resolve(hooks.fire('CwdChanged', { name: root ?? '', cwd: root, previous: from }))
      .catch(() => {
        /* a user's automation failing is not the workspace's problem */
      });
  });
}
