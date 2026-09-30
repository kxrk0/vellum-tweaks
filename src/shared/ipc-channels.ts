/**
 * IPC channel constants. Namespaced to avoid collisions and aid grep-ability.
 * Every channel must appear here — no magic strings in handler or preload code.
 */
export const IPC = {
  Workspace: {
    OpenFolder: 'workspace:open-folder',
    /** invoke(absPath: string): string | null — opens the given folder
     *  directly without prompting the OS dialog. Used by the welcome
     *  screen recents list. Returns the path on success, null if the
     *  directory cannot be opened. */
    OpenAtPath: 'workspace:open-at-path',
    /** invoke(): void — detach from any repo (project-less chat). */
    CloseRoot: 'workspace:close-root',
    /** invoke(): { name; path } | null — OS folder picker; attaches a
     *  read-only secondary root (multi-root) and persists the set. */
    AttachRoot: 'workspace:attach-root',
    /** invoke(name: string): void — detach one attached root by name. */
    DetachRoot: 'workspace:detach-root',
    /** invoke(): Array<{ name; path }> — currently attached read-only roots. */
    ListAttachedRoots: 'workspace:list-attached-roots',
    GetCurrent: 'workspace:get-current',
    /** Main → renderer broadcast: string | null — the bound root changed
     *  without the renderer asking (the agent adopted the default folder). */
    RootChanged: 'workspace:root-changed',
    RecentFolders: 'workspace:recent-folders',
    GetAllFiles: 'workspace:get-all-files',
    /** invoke(): string[] — dependency names from the workspace package.json
     *  (all four dependency fields, sorted). Backs the @docs mention list. */
    Dependencies: 'workspace:dependencies',
    Search: 'workspace:search',
    /** invoke(workspacePath: string): WorkspaceSettings — loads .vellum/settings.json. */
    GetSettings: 'workspace:get-settings',
    /** invoke(workspacePath: string, patch: Partial<WorkspaceSettings>): void — deep-merges
     *  the patch into .vellum/settings.json and invalidates the loader cache. */
    SaveSettings: 'workspace:save-settings'
  },
  Chat: {
    SendMessage: 'chat:send-message',
    /** invoke: send a rich user message with ContentBlock[]. */
    SendRichMessage: 'chat:send-rich-message',
    /** invoke: queue a steering message while a turn runs. Accepts a plain
     *  string or RichContentBlock[] (attachments). Returns { queued: boolean }
     *  — false means no turn in flight, send normally. */
    QueueUserMessage: 'chat:queue-user-message',
    /** invoke: drop all queued (not yet injected) steering messages.
     *  Returns { cancelled: number }. */
    CancelQueuedMessages: 'chat:cancel-queued-messages',
    Abort: 'chat:abort',
    Reset: 'chat:reset',
    ChangeMode: 'chat:change-mode',
    ChangeModel: 'chat:change-model',
    /** Main → renderer broadcast: AgentEvent objects. */
    AgentEvent: 'chat:agent-event',
    /** invoke: truncate agent history at messageIndex, re-run with newText. */
    EditAndResubmit: 'chat:edit-and-resubmit',
    /** invoke: fork current chat through messageIndex; returns new chatId string. */
    Fork: 'chat:fork',
    /** invoke(userTurnIndex: number): CheckpointRewindResult — restore the
     *  workspace to that turn's snapshot AND cut the transcript back to it. */
    RewindTo: 'chat:rewind-to',
    /** invoke(filePath: string): AIAuthorshipEntry[] */
    GetAIAuthorshipForFile: 'chat:get-ai-authorship-for-file',
    /** invoke(question: string): SideAnswer — `/btw`: asked about the active
     *  session, answered from its transcript, written into nothing. */
    SideQuestion: 'chat:side-question',
    /** invoke(request: string): TaskPlanDraftResult — `/plan-tasks`: the chat's
     *  model splits a change into a tree of fleet tasks, for review. */
    DraftTaskPlan: 'chat:draft-task-plan'
  },
  /** File system dialogs — save/open via main-process electron dialog. */
  Fs: {
    SaveFileDialog: 'fs:save-file-dialog'
  },
  Secrets: {
    SetKey: 'secrets:set-key',
    DeleteKey: 'secrets:delete-key',
    ListConfigured: 'secrets:list-configured',
    /** Workspace-scoped key variants — pass workspacePath as extra arg. */
    SetWorkspaceKey: 'secrets:set-workspace-key',
    DeleteWorkspaceKey: 'secrets:delete-workspace-key',
    ListWorkspaceKeys: 'secrets:list-workspace-keys'
  },
  Models: {
    List: 'models:list',
    /** invoke(providerId, key): { valid, error? } — auth-probes the key. */
    ValidateKey: 'models:validate-key'
  },
  /**
   * Editor surface — opens a file's content for the renderer's Monaco
   * editor, persists edits back via WorkspaceService.writeFile.
   * Distinct from agent-driven file ops (which run through tool calls).
   */
  Editor: {
    /** invoke: read a file → returns { content, language, path }. */
    OpenFile: 'editor:open-file',
    /** invoke: persist a tab's content. */
    SaveFile: 'editor:save-file'
  },
  /**
   * Diff approval — the agent's write_to_file / replace_in_file tools
   * pause and ask the user to approve via Monaco's diff editor before
   * touching disk. Main broadcasts a Request and waits for the
   * renderer's Response (correlated by id).
   */
  Diff: {
    /** Main → renderer broadcast: { id, path, current, proposed, reason? }. */
    Request: 'diff:request',
    /** invoke from renderer: { id, decision, edited? } resolves the
     *  pending tool-side promise in main. */
    Response: 'diff:response',
    /** Main → renderer broadcast: { id, path } — the file being reviewed changed
     *  on disk while the overlay was open. */
    ExternalChange: 'diff:external-change',
    /** invoke from renderer: id — asks main to re-read the file and re-broadcast
     *  the pending diff request with the fresh on-disk content as the new baseline. */
    RefreshCurrent: 'diff:refresh-current',
  },
  /**
   * Terminal pane — multi-session PTY (or child_process fallback)
   * managed in main, surfaced to the renderer's xterm.js panel.
   * `execute_command` tool also flows through here so its output is
   * visible live, not just as a tool-result string.
   */
  Terminal: {
    /** invoke: create a new pty session → returns { id }. */
    Create: 'terminal:create',
    /** invoke(id): reattach to a live session after a renderer reload —
     *  returns its meta with the buffered output tail, or null if gone. */
    Attach: 'terminal:attach',
    /** invoke (fire-and-forget OK): write user keystrokes to pty stdin. */
    Write: 'terminal:write',
    /** invoke: pty resize when xterm dimensions change. */
    Resize: 'terminal:resize',
    /** invoke: kill the pty + drop the session. */
    Dispose: 'terminal:dispose',
    /** invoke: list active sessions (recovery path on renderer mount). */
    List: 'terminal:list',
    /** invoke: run a one-shot command in a (new or named) session,
     *  buffering output for the agent's `execute_command` tool. */
    Run: 'terminal:run',
    /** Main → renderer broadcast: { id, data } chunks of pty output. */
    Output: 'terminal:output',
    /** Main → renderer broadcast: { id, code } when a session exits. */
    Exit: 'terminal:exit',
    /** invoke: returns all built-in + user terminal profiles. */
    ListProfiles: 'terminal:list-profiles',
    /** invoke(profile): void — create/update a user profile. */
    SaveProfile: 'terminal:save-profile',
    /** invoke(id): void — delete a user profile. */
    DeleteProfile: 'terminal:delete-profile'
  },
  Window: {
    Minimize: 'window:minimize',
    MaximizeToggle: 'window:maximize-toggle',
    Close: 'window:close',
    IsMaximized: 'window:is-maximized',
    /** invoke(active: boolean): void — shrink the frame to the first-run
     *  wizard while it is up, and put it back when it closes. */
    FirstRun: 'window:first-run'
  },
  /**
   * Context engineering — token accounting, auto-compact pipeline,
   * Inspector overlay data feed. Phase 4 of the roadmap; unique to
   * Vellum among AI IDEs (Claude Code parity, GUI-first).
   */
  Context: {
    /** invoke: returns the latest ContextBreakdown snapshot. */
    GetBreakdown: 'context:get-breakdown',
    /** invoke: kick off a manual compaction with optional focus. */
    CompactRequest: 'context:compact-request',
    /** invoke: toggle the muted flag on a section (UI marker only
     *  in Phase 4; later phases will use it to actually exclude). */
    SetSectionMuted: 'context:set-section-muted',
    /** Main → renderer broadcast: live token usage updates fired
     *  after every assistant turn / tool result. */
    UsageUpdate: 'context:usage-update',
    /** Main → renderer broadcast: compaction progress updates. */
    CompactProgress: 'context:compact-progress',
    /** Main → renderer broadcast: compaction finished with result. */
    CompactDone: 'context:compact-done'
  },
  /**
   * Memory store — auto-memory entries Vellum writes about the
   * workspace. Per-workspace MEMORY.md index + topic files at
   * userData/projects/<hash>/memory/.
   */
  Memory: {
    List: 'memory:list',
    Get: 'memory:get',
    Save: 'memory:save',
    Delete: 'memory:delete',
    /** Main → renderer broadcast: memory store changed (UI refresh). */
    Changed: 'memory:changed',
    /** Main → renderer broadcast: { text } — a durable preference extracted
     *  from a user correction, offered as a one-click memory save. */
    Suggestion: 'memory:suggestion'
  },
  /**
   * Path-scoped rules — `.vellum/rules/*.md` with YAML frontmatter
   * for `paths` glob array.
   */
  Rules: {
    List: 'rules:list',
    Get: 'rules:get',
    Save: 'rules:save',
    Delete: 'rules:delete',
    Changed: 'rules:changed'
  },
  /**
   * CLAUDE.md cascade — debug surface for the Inspector's claudemd
   * category. Returns the merged tree currently loaded into the
   * agent's system prompt.
   */
  ClaudeMd: {
    GetLoaded: 'claudemd:get-loaded',
    /** Main → renderer broadcast: cascade re-loaded (file watcher fired). */
    Changed: 'claudemd:changed'
  },
  /**
   * Editor diagnostics bridge — main asks renderer for the current set
   * of Monaco markers so the `get_diagnostics` tool can surface them to
   * the agent. Request/response pair correlated by UUID.
   */
  /** The rail's Browser tab, driven by the agent. The hidden offscreen
   *  window the browser tools used to drive was a SECOND browser: the model
   *  reported opening a page while the tab the user was looking at still
   *  showed whatever they had typed. These commands round-trip through the
   *  renderer because the <webview> only exists there. */
  /** Screenshots the agent captured, read back at full resolution. The
   *  renderer cannot load them with a file:// URL — img-src is 'self' data:
   *  blob: and widening it to file: to show a thumbnail is a bad trade — so
   *  the bytes come through here, on demand, only when one is opened. */
  Screenshot: {
    /** invoke(absPath): data URL, or null when the file is gone or out of
     *  bounds. Confined to the app's own screenshots directory. */
    Read: 'screenshot:read',
  },

  RailBrowser: {
    /** Main → renderer: { id, action, ... } — drive the rail's webview. */
    Request: 'rail-browser:request',
    /** invoke from renderer: { id, ok, ... } resolves the pending tool call. */
    Response: 'rail-browser:response',
  },

  Diagnostics: {
    /** Main → renderer broadcast: { id, pathFilter? } — collect markers. */
    Request: 'diagnostics:request',
    /** invoke from renderer: { id, markers[] } resolves pending tool promise. */
    Response: 'diagnostics:response',
    /** Main → renderer broadcast — the LSP pre-flight found NEW TypeScript
     *  errors an agent edit introduced: { path, count, preview[] }. Drives
     *  the composer status-line diagnostics chip. */
    Preflight: 'diagnostics:preflight'
  },
  /**
   * UI-driven filesystem operations — invoked by tree context menu / drag-drop.
   * These bypass diff-approval because the user is making the change directly.
   */
  WorkspaceFs: {
    CreateFile: 'workspace-fs:create-file',
    CreateDirectory: 'workspace-fs:create-directory',
    Rename: 'workspace-fs:rename',
    Delete: 'workspace-fs:delete',
    Copy: 'workspace-fs:copy',
    RevealInOS: 'workspace-fs:reveal-in-os'
  },
  /**
   * Git status — live workspace diff decoration for the file tree.
   * Renderer invokes Status for a point-in-time snapshot; main
   * broadcasts StatusUpdate every ~5 s when a workspace is open.
   */
  Git: {
    /** invoke: returns GitStatusSummary | null for current workspace. */
    Status: 'git:status',
    /** Main → renderer broadcast: GitStatusSummary when changed. */
    StatusUpdate: 'git:status-update',
    /** invoke(path, line): BlameLineResult | null — single-line porcelain blame. */
    BlameLine: 'git:blame-line',
    /** invoke(): string — generates a Conventional Commit message from staged diff. */
    GenerateCommitMessage: 'git:generate-commit-message',
    /** invoke({ name, checkout? }): void — create a local branch (default: also check out). */
    CreateBranch: 'git:create-branch',
    InitRepo: 'git:init-repo',
    /** invoke(name): void — check out an existing branch. */
    Checkout: 'git:checkout',
    /** invoke(): { current: string; branches: string[] } — local branches. */
    Branches: 'git:branches',
    /** invoke(path): void — discard a file's uncommitted changes (checkout
     *  from HEAD; untracked files are deleted). DESTRUCTIVE — the renderer
     *  confirms before calling. */
    DiscardFile: 'git:discard-file',
    /** invoke(): void — discard EVERY uncommitted change (checkout HEAD --.
     *  + clean -fd). DESTRUCTIVE — renderer double-confirms. */
    DiscardAll: 'git:discard-all',
    /** invoke({ path, hunk }): void — stage ONE hunk (text starts at its
     *  @@ header) via `git apply --cached`. */
    StageHunk: 'git:stage-hunk',
    /** invoke({ path, hunk }): void — reverse-unstage ONE hunk
     *  (`git apply --cached -R`). */
    UnstageHunk: 'git:unstage-hunk',
    /** invoke({ path, hunk }): void — DESTRUCTIVE: reverse-apply ONE hunk
     *  against the working tree (undo the edit on disk). */
    DiscardHunk: 'git:discard-hunk',
    /** invoke(): string — `git diff --cached` (the staged side). */
    GetStagedDiff: 'git:get-staged-diff',
    /** invoke(): string — bare `git diff` (unstaged side only). */
    GetUnstagedDiff: 'git:get-unstaged-diff',
    /** invoke(path): void — `git add -- <path>` (stage a whole file;
     *  the untracked-file path in the Changes panel). */
    StageFile: 'git:stage-file',
    /** invoke(): void — `git add -A` (stage everything). */
    StageAll: 'git:stage-all',
    /** invoke(): void — `git reset` (mixed, pathless): unstage everything,
     *  working tree untouched. */
    UnstageAll: 'git:unstage-all',
    /** invoke(): string — returns the full `git diff` of the workspace (unstaged + staged).
     *  Returns an empty string when the tree is clean. Throws if no workspace is open. */
    GetDiff: 'git:get-diff',
    /** invoke(): IntentGroupResult | null — clusters the working-tree diff by intent
     *  via the fast model. Null = nothing to group / no key / model failure —
     *  callers fall back to the raw diff. */
    GroupDiffByIntent: 'git:group-diff-by-intent',
    /** invoke(path): string — the file's content at HEAD (`git show HEAD:<rel>`).
     *  Returns an empty string when the file is untracked / new. Used to seed the
     *  side-by-side diff editor (HEAD vs working tree). Throws if no workspace. */
    GetFileAtHead: 'git:get-file-at-head',
    /** invoke({ message, addAll? }): { hash, branch } — stage (when addAll, default true)
     *  and commit. Does NOT push. Throws when no workspace is open / nothing to commit. */
    Commit: 'git:commit',
    /** invoke({ remote?, force? }): { branch, output } — push the current
     *  branch to the named remote (default `origin`). Refuses main/master
     *  unless force is explicitly true. Never force-pushes silently. */
    Push: 'git:push',
    /** invoke({ remote?, rebase? }): { output } — pull the current branch.
     *  Refuses on a dirty tree: a merge on top of uncommitted work is the
     *  one git operation whose undo needs the reflog. */
    Pull: 'git:pull',
    /** invoke({ remote? }): { ahead, behind } — fetch and report the gap
     *  without touching the working tree. */
    Fetch: 'git:fetch',
    /** invoke({ name, url }): void — add a remote to this repository. */
    AddRemote: 'git:add-remote',
    /** invoke(limit?): OutgoingCommits — commits on this branch that the
     *  upstream does not have yet, newest first. */
    Outgoing: 'git:outgoing'
  },
  /**
   * Git + GitHub connection state — the answer to "can this machine talk to
   * git and to GitHub, and as whom". Separate from Git.Status, which is the
   * working tree; this one is the wiring around it.
   */
  GitConnection: {
    /** invoke(force?: boolean): GitConnection — cached 15s unless forced. */
    Status: 'git-connection:status',
    /** invoke({ name, email }): void — writes global user.name/user.email. */
    SetIdentity: 'git-connection:set-identity',
    /** Main → renderer broadcast: GitConnection after any change. */
    Changed: 'git-connection:changed',
  },
  /**
   * GitHub account + repositories. Sign-in runs `gh auth login --web` in a
   * real PTY so the device code is visible and the token stays in gh's
   * keyring; the PAT path is the fallback for machines without gh.
   */
  GitHub: {
    /** invoke(): { sessionId } — starts an interactive sign-in in a terminal
     *  session the renderer then adopts. */
    Login: 'github:login',
    /** invoke(): void — `gh auth logout` for github.com, plus our PAT. */
    Logout: 'github:logout',
    /** invoke(token): void — store a Personal Access Token (SecretStore). */
    SetToken: 'github:set-token',
    /** invoke(): boolean — true when a PAT is stored (never returns it). */
    HasToken: 'github:has-token',
    /** invoke(limit?): GhRepoSummary[] — repos the user can clone. */
    ListRepos: 'github:list-repos',
    /** invoke({ nameWithOwner, parentDir }): string — clone, return the path. */
    Clone: 'github:clone',
    /** invoke({ name, private }): string — publish the open folder, return URL. */
    Publish: 'github:publish',
    /** invoke(): string — the default parent folder a clone lands in. */
    DefaultCloneDir: 'github:default-clone-dir',
  },
  /**
   * Recommended MCP servers, bundled with the app. One click writes the
   * server into mcp.json; the secret it needs is stored separately and
   * expanded at spawn, so the config file never carries a token.
   */
  McpCatalog: {
    /** invoke(): McpCatalogEntry[] */
    List: 'mcp-catalog:list',
    /** invoke({ id, scope, secrets? }): void — install an entry. */
    Install: 'mcp-catalog:install',
  },
  /**
   * Local HTTP API server — Phase B "vellum serve". Localhost-only,
   * read-only JSON endpoints. Renderer drives lifecycle from /serve slash.
   */
  ApiServer: {
    /** invoke(): ApiServerStatus */
    Status: 'api-server:status',
    /** invoke(port?: number): ApiServerStatus — boot or restart on port. */
    Start: 'api-server:start',
    /** invoke(): ApiServerStatus */
    Stop: 'api-server:stop',
  },
  /**
   * Hooks system — event-driven automation. Settings UI manages
   * config; HookManager runs them at lifecycle events.
   */
  Hooks: {
    List: 'hooks:list',
    Get: 'hooks:get',
    Save: 'hooks:save',
    Delete: 'hooks:delete',
    /** invoke: dry-run a hook against a sample payload (Studio test). */
    DryRun: 'hooks:dry-run',
    /** Main → renderer broadcast: hook config changed. */
    Changed: 'hooks:changed',
    /** Main → renderer broadcast: hook fired (UI activity feed). */
    Fired: 'hooks:fired'
  },
  /**
   * Language Server Protocol bridge — tsserver-backed providers for
   * definition, references, hover, rename, and workspace symbol search.
   * All channels are renderer-invoke → main-handle.
   */
  Lsp: {
    WorkspaceSymbol: 'lsp:workspace-symbol',
    /**
     * main → renderer push (ipcRenderer.on).
     * Fired once per missing server per session so the editor can show an
     * install hint banner. Payload: LspMissingServerHint.
     */
    MissingServer: 'lsp:missing-server'
  },
  /**
   * Chat sessions — SQLite-backed multi-session persistence.
   * Create, switch, list, delete, rename, and auto-title sessions.
   */
  ChatSessions: {
    /** invoke(workspaceId): ChatSession — create a new session and make it active. */
    Create: 'chat-sessions:create',
    /** invoke(chatId): void — load history, replace agent state, broadcast init-state. */
    Switch: 'chat-sessions:switch',
    /** invoke(workspaceId): ChatSession[] */
    List: 'chat-sessions:list',
    /** invoke(chatId): void */
    Delete: 'chat-sessions:delete',
    /** Main → renderer broadcast: a session was deleted (carries the chatId). */
    Removed: 'chat-sessions:removed',
    /** invoke(chatId, title): void */
    Rename: 'chat-sessions:rename',
    /** invoke(chatId, text): { ok, queued, error? } — message a LIVE (parked
     *  or running) background session without switching to it. Running →
     *  steering queue; idle-but-live → new turn. */
    SendTo: 'chat-sessions:send-to',
    /** invoke(chatId): { ok, error? } — abort a RUNNING background session's
     *  turn without switching to it (the sidebar row's stop action). */
    AbortSession: 'chat-sessions:abort-session',
    /** invoke(chatId, archived): void — toggle a session's archived flag. */
    SetArchived: 'chat-sessions:set-archived',
    /** invoke(chatId): string — generates 3-5 word title via fast model, updates db. */
    GenerateTitle: 'chat-sessions:generate-title',
    /** invoke(chatId): string — full chat transcript as a Markdown document
     *  (frontmatter + per-turn sections). Used by the export action and the
     *  /export-markdown slash command. */
    ExportMarkdown: 'chat-sessions:export-markdown',
    /** invoke(chatId): HistoryTurn[] — flat user/assistant text replay used
     *  by the Hub sidebar when switching into a persisted chat. */
    GetHistory: 'chat-sessions:get-history',
    /** invoke(): string | null — last-active chat id from AppSettings.
     *  Returns null if missing or the referenced session was deleted. */
    GetLastActive: 'chat-sessions:get-last-active',
    /** invoke(query, limit?): ChatSearchHit[] — FTS5 search across all
     *  messages.body. Returns up to `limit` chat ids with snippet context. */
    Search: 'chat-sessions:search',
    /** Main → renderer broadcast: ChatSession updated (title change, etc.). */
    Changed: 'chat-sessions:changed'
  },

  /**
   * Snippets — user + workspace-level VSCode-compat snippet library.
   * Surfaced in the editor via Monaco completion providers.
   */
  Snippets: {
    /** invoke(): SnippetEntry[] */
    List: 'snippets:list',
    /** invoke(entry): void */
    Save: 'snippets:save',
    /** invoke(id): void */
    Delete: 'snippets:delete',
    /** Main → renderer broadcast: snippet store changed. */
    Changed: 'snippets:changed'
  },

  /**
   * Subagent dispatch — Phase 14D. Renderer can list/abort running subagents;
   * main broadcasts a snapshot after every state change.
   */
  Subagents: {
    /** invoke(): SubagentSummary[] */
    List: 'subagents:list',
    /** invoke(id: string): void */
    Abort: 'subagents:abort',
    /** Main → renderer broadcast: SubagentSummary[] snapshot after every change. */
    Update: 'subagents:update',
    /** Main → renderer: { subagentId, event } — a child agent's AgentEvent
     *  stream, so the renderer can render each subagent's live transcript. */
    Event: 'subagents:event'
  },

  /**
   * MCP server management — configure, start, stop, and monitor
   * Model Context Protocol servers connected to Vellum's agent.
   */
  Mcp: {
    /** invoke(): MCPServerConfig[] */
    ListServers: 'mcp:list-servers',
    /** invoke(config: MCPServerConfig): void — add or replace a server. */
    SaveServer: 'mcp:save-server',
    /** invoke(name: string): void */
    DeleteServer: 'mcp:delete-server',
    /** invoke(name: string): void — connect and load tools. */
    /** invoke(name: string): void — disconnect. */
    /** invoke(name: string): void — stop then start. */
    RestartServer: 'mcp:restart-server',
    /** invoke(): MCPServerStatus[] — every configured server's live state.
     *  Without it a panel can only assume "disconnected" until the next
     *  broadcast, which is how a connected server read as 0/1. */
    Statuses: 'mcp:statuses',
    /** invoke(): McpToolSummary[] — the tools currently bridged, by server. */
    ListTools: 'mcp:list-tools',
    /** Main → renderer broadcast: MCPServerStatus when state changes. */
    StatusUpdate: 'mcp:status-update'
  },

  /**
   * Project DNA — structural fingerprint of the workspace. Scanned
   * once on demand, cached in userData, editable by the user.
   * `run` is fire-and-forget (scan kicks off in main); `save` persists
   * user edits; `Changed` is a broadcast after scan or save.
   */
  DNA: {
    /** invoke(): ProjectDNA | null — returns cached DNA or null if never scanned. */
    Get: 'dna:get',
    /** invoke(): void — kicks off a fresh scan (non-blocking; Changed fires when done). */
    Run: 'dna:run',
    /** invoke(dna: ProjectDNA): void — persists user-edited DNA. */
    Save: 'dna:save',
    /** Main → renderer broadcast: ProjectDNA after scan or save. */
    Changed: 'dna:changed'
  },

  /**
   * Project brain — `.vellum/brain/*.md`. What the agent knows about THIS
   * repository that grep cannot tell it: the subsystem map, the rules that
   * bite, the decisions behind them, and where an edit is felt. Built on
   * request, never in the background: it reads the repo and, for the two
   * distilled sections, spends a turn of the user's own model.
   */
  Brain: {
    /** invoke(): BrainStatus — per-section claim and stale counts. */
    Status: 'brain:status',
    /** invoke(): BrainSectionView[] — every section with its claims. */
    Read: 'brain:read',
    /** invoke(section, text): boolean — take a claim the user says is wrong out of its section. */
    RemoveClaim: 'brain:remove-claim',
    /** invoke(section: 'pitfalls' | 'decisions', text, at?: { path, line }): number — the user's own note. */
    AddNote: 'brain:add-note',
    /** invoke(): BrainBuildEstimate — what a build would read, before it does. */
    Estimate: 'brain:estimate',
    /** invoke(): BrainBuildReport — run the build. */
    Build: 'brain:build',
    /** invoke(): { reanchored, stale, cleared } — re-check every anchor. */
    Refresh: 'brain:refresh',
    /** Main → renderer broadcast: BrainStatus after a build or refresh. */
    Changed: 'brain:changed',
    /** invoke(): PendingLessons[] — lessons from landed tasks, awaiting a yes. */
    PendingLessons: 'brain:pending-lessons',
    /** invoke(taskId, indices: number[]): number — write the accepted ones; the rest are dropped. */
    AcceptLessons: 'brain:accept-lessons',
    /** Main → renderer broadcast: the pending lessons changed. */
    LessonsChanged: 'brain:lessons-changed'
  },

  /**
   * Skill engine — user + workspace + built-in SKILL.md files.
   * CRUD operations are invoke; Changed is a broadcast from the file watcher.
   */
  Skills: {
    /** invoke(): SkillSummary[] — load-all and return summaries. */
    List: 'skills:list',
    /** invoke(id: string): SkillEntry | null */
    Get: 'skills:get',
    /** invoke(id, frontmatter, body): void — persist to user skills dir. */
    Save: 'skills:save',
    /** invoke(id: string): void */
    Delete: 'skills:delete',
    /** invoke(skillId, args): string — user-triggered execution path. */
    Execute: 'skills:execute',
    /** Main → renderer broadcast: SkillSummary[] after any change. */
    Changed: 'skills:changed'
  },

  /**
   * Agent profile management — `.vellum/agents/<name>.md` files.
   * Builtins (`agent` / `plan` / `general-purpose` / etc.) are read-only;
   * Save/Delete refuse to touch them. Scope is `project` (workspace
   * `.vellum/agents/`) or `user` (`~/.vellum/agents/`); list aggregates
   * both plus builtins.
   */
  Agents: {
    /** invoke(): AgentDef[] — read-only union of all sources. */
    List: 'agents:list',
    /** invoke(payload: AgentSavePayload): { ok: boolean; error?: string } */
    Save: 'agents:save',
    /** invoke(name: string): { ok: boolean; error?: string } */
    Delete: 'agents:delete',
    /** Main → renderer broadcast: AgentDef[] after Save or Delete. */
    Changed: 'agents:changed'
  },

  /**
   * Composer — multi-file structured agent edits (Phase 19).
   * Main broadcasts a Request, renderer shows the overlay, then invokes
   * Response with the user's decision (correlated by id).
   */
  Composer: {
    /** Main → renderer broadcast: { id, plan }. */
    Request: 'composer:request',
    /** invoke from renderer: { id, decision } resolves the pending tool promise. */
    Response: 'composer:response'
  },

  /**
   * Background task manager — Phase 20B.
   * list/dispatch/abort/merge are invoke; Update and Output are broadcasts.
   */
  Background: {
    /** invoke(): BackgroundTaskSummary[] */
    List: 'background:list',
    /** invoke(req: BackgroundDispatchRequest): BackgroundTaskSummary */
    Dispatch: 'background:dispatch',
    /** invoke(id: string): void */
    Abort: 'background:abort',
    /** invoke(id: string): void — merge worktree branch into current branch. */
    Merge: 'background:merge',
    /** invoke(id: string, files?: string[]): { files } — write the task's
     *  changes (or only those files) into the working tree, uncommitted. */
    Apply: 'background:apply',
    /** invoke(id: string, text: string): void — a note to a running task, read at its next step. */
    Tell: 'background:tell',
    /** invoke(id: string): BackgroundTaskSummary — a failed or stopped task, asked for again. */
    Retry: 'background:retry',
    /** invoke(): { removed, kept } — drop the worktrees and branches nothing needs any more. */
    Tidy: 'background:tidy',
    /** invoke(id: string): { sessionId } — a shell opened in the task's worktree. */
    OpenTerminal: 'background:open-terminal',
    /** invoke(): { merged, stoppedAt? } — merge every task ready on its own, stopping at the first that will not. */
    MergeReady: 'background:merge-ready',
    /** invoke(taskId): void — take a merged task's work back out with new commits. */
    UndoMerge: 'background:undo-merge',
    /** invoke(group: string): { taskId, why } — the lane of an attempts race the model would keep. */
    JudgeAttempts: 'background:judge-attempts',
    /** invoke(id: string, question: string): string — answered from the task's diff, read-only. */
    AskAboutTask: 'background:ask-about-task',
    /** main→renderer: a clicked notification's NotificationTarget, to open. */
    OpenFromNotification: 'background:open-from-notification',
    /** invoke(id: string): { url } — start the task's dev server in its worktree. */
    Preview: 'background:preview',
    /** invoke(id: string): void — stop it. */
    StopPreview: 'background:stop-preview',
    /** invoke(id: string): { branch, shortstat, diff } — review a worktree
     *  task's changes (committed vs merge-base + uncommitted) before merging. */
    Diff: 'background:diff',
    /** invoke(id: string): string — open a PR from a finished task's branch
     *  (gh CLI); returns the PR URL. */
    OpenPR: 'background:open-pr',
    /** invoke(id: string): { branch } — push a `/fix-pr` task's commits to its
     *  pull request's branch, never forced (background/pr-task.ts). */
    PushToPr: 'background:push-to-pr',
    /** invoke(id: string): void — set aside a finished attempt: remove its
     *  worktree and branch, keep the row and its transcript. */
    Discard: 'background:discard',
    /** Main → renderer broadcast: BackgroundTaskSummary[] after any state change. */
    Update: 'background:update',
    /** Main → renderer broadcast: { id, line } — streamed output from a running task. */
    Output: 'background:output'
  },
  /** The user's scheduled fleet tasks for the bound project (automations/). */
  Automations: {
    /** invoke(): AutomationView[] */
    List: 'automations:list',
    /** invoke(draft: AutomationDraft): AutomationSaveResult — create or update. */
    Save: 'automations:save',
    /** invoke(id): boolean */
    Remove: 'automations:remove',
    /** invoke(id, enabled): AutomationView | null */
    SetEnabled: 'automations:set-enabled',
    /** invoke(id): AutomationView | null — dispatch a run now. */
    RunNow: 'automations:run-now',
    /** Main → renderer broadcast: something changed; list again. */
    Changed: 'automations:changed'
  },

  /**
   * The repository sentinel (main/sentinel/): a standing goal for the bound
   * project and the proposals it makes toward it.
   */
  Sentinel: {
    /** invoke(): SentinelView */
    Get: 'sentinel:get',
    /** invoke(config: Partial<SentinelConfig>): SentinelSaveResult */
    Save: 'sentinel:save',
    /** invoke(): SentinelView — look now instead of at the next cadence. */
    PatrolNow: 'sentinel:patrol-now',
    /** invoke(proposalId, edit?: SentinelProposalEdit): SentinelView — start its fleet task. */
    Start: 'sentinel:start',
    /** invoke(proposalId, runner: string, edit?: SentinelProposalEdit): SentinelView — start it on that runner. */
    Send: 'sentinel:send',
    /** invoke(proposalId, reason: SentinelDismissReason): SentinelView */
    Dismiss: 'sentinel:dismiss',
    /** invoke(source: SentinelSource): SentinelView — bring a quiet source back. */
    Unmute: 'sentinel:unmute',
    /** invoke(): SentinelGoalIdea[] — goals the bound repository plainly invites. */
    GoalIdeas: 'sentinel:goal-ideas',
    /** invoke(): SentinelProposal[] — everything it proposed here, newest first. */
    History: 'sentinel:history',
    /** invoke(rest: boolean): SentinelView — rest for a day, or wake now. */
    Rest: 'sentinel:rest',
    /** Main → renderer broadcast: SentinelView after any change. */
    Changed: 'sentinel:changed'
  },

  /**
   * Workspace-derived suggested tasks — welcome-screen chips built from
   * churn + git status templates (no model call).
   */
  Suggestions: {
    /** invoke(): SuggestedTask[] */
    Get: 'suggestions:get'
  },
  /** The hidden agent browser — passive views for the tool rail. */

  /** Chat code-block actions. */
  Snippet: {
    /** invoke(path, content): { applied, noop? } — route a chat code block
     *  through the diff-approval queue and write it on accept. */
    Apply: 'snippet:apply'
  },

  /** Live preview — feeds the rail's Preview tab. */
  Preview: {
    /** invoke(): string[] — dev-server URLs sniffed from terminal output
     *  (http://localhost:PORT), newest first, 30-min TTL. */
    DevServers: 'preview:dev-servers',
    /** send({ url, errors }) — the renderer reports the active preview so the
     *  agent's system prompt knows what's on screen + its console errors. */
    ReportState: 'preview:report-state',
    /** invoke(url): ExternalOpenResult — open the page on screen in the OS
     *  browser; a local file only when it is a page (core/external-open.ts). */
    OpenExternal: 'preview:open-external'
  },

  /**
   * Semantic index — embedding-backed code search pipeline.
   * Status/reindex/cancel are invoke; Progress/Error are broadcasts.
   */
  Index: {
    /** invoke(): IndexProgress + count. */
    Status: 'index:status',
    /** invoke(query: string, k?: number): string[] — semantic file search over
     *  the vector index; returns relative paths ranked by relevance, deduped.
     *  Empty array when indexing is not configured or the index is empty
     *  (callers fall back to filename matching). */
    Search: 'index:search',
    /** invoke(): void — kicks off a full workspace reindex (non-blocking). */
    Reindex: 'index:reindex',
    /** invoke(): void — cancel in-progress indexing. */
    Cancel: 'index:cancel',
    /** invoke(): EmbedderConfig */
    GetSettings: 'index:get-settings',
    /** invoke(config: EmbedderConfig): void — persists and restarts pipeline. */
    SetSettings: 'index:set-settings',
    /** invoke(url: string): { chunks: number } — ingest a docs URL into the
     *  vector index (Readability→markdown→heading chunks→embed). */
    AddDocs: 'index:add-docs',
    /** invoke(): Array<{ url: string; chunks: number }> — ingested docs sources. */
    ListDocs: 'index:list-docs',
    /** invoke(url: string): void — remove one ingested docs source. */
    RemoveDocs: 'index:remove-docs',
    /** Main → renderer broadcast: IndexProgress snapshot after each batch. */
    Progress: 'index:progress',
    /** Main → renderer broadcast: string error message. */
    Error: 'index:error'
  },

  /** Remote runners — dispatch a task to another machine's `vellum serve`. */
  Remote: {
    /** invoke(): RemoteRunner[] */
    List: 'remote:list',
    /** invoke({ name, url, token }): void — upserts; token goes to SecretStore. */
    Save: 'remote:save',
    /** invoke(name: string): void */
    Delete: 'remote:delete',
    /** invoke(name: string, prompt: string): { queued: boolean } — POSTs to
     *  the runner's /v1/chat/send with its bearer token. */
    Run: 'remote:run',
    /** invoke(name: string): { title; updated; messageCount; lastAssistant } —
     *  reads the runner's most recent chat's last assistant reply. */
    Peek: 'remote:peek',
    /** invoke(name: string, prompt: string): RemoteOutcome — subscribes to
     *  the runner's /v1/events FIRST, then dispatches, then reads the stream
     *  to the end of the turn. Subscribing first is what removes the race:
     *  SSE has no replay, so a watcher that connects after the POST misses
     *  whatever already happened. */
    Watch: 'remote:watch',
    /** invoke(name: string): { aborted: boolean } — POSTs the runner's
     *  /v1/chat/abort. False means nothing was running, which is an answer. */
    Abort: 'remote:abort',
    /** invoke(): RemoteFleet[] — every runner's worktree tasks, one entry per
     *  runner; a runner that cannot be read carries its `failure`. */
    Fleets: 'remote:fleets',
    /** invoke(name: string, request: RemoteTaskRequest): BackgroundTaskSummary
     *  — answers once the task runs on that machine. */
    SendTask: 'remote:send-task',
    /** invoke(name: string, id: string): { branch; shortstat; diff } */
    TaskDiff: 'remote:task-diff',
    /** invoke(name: string, id: string): { aborted: boolean } */
    TaskAbort: 'remote:task-abort',
    /** invoke(name: string, id: string): string — the pull request's URL. */
    TaskOpenPr: 'remote:task-open-pr',
    /** invoke(name: string, id: string): void — removes its worktree and branch. */
    TaskDiscard: 'remote:task-discard',
    /** invoke(name: string, chatId: string): HistoryTurn[] — a task's
     *  transcript on that runner, as the desktop draws one. */
    TaskTranscript: 'remote:task-transcript',
    /** invoke({ name, url, token }): RunnerProbe — asks a runner what it is
     *  before it is saved; rejects with the reason it cannot be used. */
    Probe: 'remote:probe',
    /** invoke(name: string, id: string): { branch; commits } — fetches a
     *  finished task's branch from the runner into this repository, under
     *  `runner/<name>/`. */
    TaskBring: 'remote:task-bring',
    /** invoke(name: string, id: string, files?: string[]): { files } — writes a
     *  finished task's changes (or only those files) into this repository's
     *  tree, uncommitted. */
    TaskApply: 'remote:task-apply',
    /** invoke(name: string, id: string, text: string): void — a note to a
     *  task running on that runner. */
    TaskTell: 'remote:task-tell',
    /** invoke(name: string, id: string): BackgroundTaskSummary — a failed or stopped runner task, asked again. */
    TaskRetry: 'remote:task-retry',
    /** invoke(name: string): { removed, kept } — tidy that runner's worktrees. */
    Tidy: 'remote:tidy',
    /** invoke(name: string): SentinelView — that runner's sentinel. */
    SentinelGet: 'remote:sentinel-get',
    /** invoke(name: string, call: RunnerSentinelCall): SentinelView — throws the runner's reason. */
    SentinelCall: 'remote:sentinel-call'
  },

  /**
   * Snapshot store — per-turn workspace state capture for temporal rewind.
   * list/get are invoke; capture/restore/compare are invoke.
   */
  Snapshots: {
    /** invoke(chatId: string): SnapshotSummary[] */
    List: 'snapshots:list',
    /** invoke(id: string): SnapshotSummary | null */
    Get: 'snapshots:get',
    /** invoke(chatId: string): SnapshotSummary — manual capture for current turn. */
    Capture: 'snapshots:capture',
    /** invoke(snapshotId: string): { restored: number; deleted: number } */
    Restore: 'snapshots:restore',
    /** invoke(snapshotIdA: string, snapshotIdB: string): FileChangeSummary[] */
    Compare: 'snapshots:compare'
  },

  /**
   * Dependency graph — import-based codebase map (Phase 23A).
   * get/build are invoke; Updated is a broadcast after incremental updates.
   */
  Graph: {
    /** invoke(): DependencyGraph | null — returns current graph or null if not built. */
    Get: 'graph:get',
    /** invoke(): void — force a full rebuild; Updated fires when done. */
    Build: 'graph:build',
    /** Main → renderer broadcast: DependencyGraph after any build or incremental update. */
    Updated: 'graph:updated'
  },

  /**
   * Staged verification — Phase 24A.
   * run kicks off all enabled stages sequentially; cancel aborts in-flight run;
   * getConfig/setConfig persist user preferences; StageUpdate is a broadcast per stage.
   */
  Verify: {
    /** invoke(filePathContext?: string[]): VerifyResult[] */
    Run: 'verify:run',
    /** invoke(): void — abort any in-flight verification run. */
    Cancel: 'verify:cancel',
    /** invoke(): VerifyConfig */
    GetConfig: 'verify:get-config',
    /** invoke(config: VerifyConfig): void */
    SetConfig: 'verify:set-config',
    /** Main → renderer broadcast: VerifyResult for the stage that just completed/started. */
    StageUpdate: 'verify:stage-update',
    /** Main → renderer broadcast: {stage, errorCount, chatId} after a turn that
     *  wrote files failed its typecheck. Advisory only — the model is never
     *  told, so it cannot answer the same turn twice. */
    TurnCheck: 'verify:turn-check'
  },

  /**
   * Build watcher — main monitors dev-server / test-runner output for error
   * patterns and broadcasts detected issues to the renderer toast system.
   */
  Watcher: {
    /** Main → renderer broadcast: WatcherErrorEvent. */
    ErrorDetected: 'watcher:error-detected'
  },

  /**
   * Audit trail — per-session structured export (Phase 25B).
   * ExportSession returns the markdown audit string; SaveAs writes it to disk
   * via Electron's save dialog.
   */
  Audit: {
    /** invoke(sessionId?: string): string — markdown audit for the session. */
    ExportSession: 'audit:export-session',
    /** invoke(sessionId?: string): { saved: boolean; filePath?: string } */
    SaveAs: 'audit:save-as'
  },

  /**
   * Architecture rules engine — Phase 25A.
   * CRUD for .vellum/architecture.yaml rules; on-demand validation;
   * Changed is a broadcast after every save or file-watcher event.
   */
  Architecture: {
    /** invoke(): ArchitectureConfig */
    GetConfig: 'arch:get-config',
    /** invoke(config: ArchitectureConfig): void */
    SetConfig: 'arch:set-config',
    /** invoke(paths?: string[]): ArchRuleViolation[] */
    Validate: 'arch:validate',
    /** Main → renderer broadcast: ArchitectureConfig after save or file-watcher fire. */
    Changed: 'arch:changed'
  },

  /**
   * Recipes — multi-step agent workflow store (Phase 27A).
   * CRUD operations are invoke; Changed is a broadcast from the file watcher.
   */
  Recipes: {
    /** invoke(): Recipe[] */
    List: 'recipes:list',
    /** invoke(id: string): Recipe | null */
    Get: 'recipes:get',
    /** invoke(recipe: Omit<Recipe,'createdAt'|'updatedAt'>): Recipe */
    Save: 'recipes:save',
    /** invoke(id: string): void */
    Delete: 'recipes:delete'
  },

  /**
   * Auto-updater — electron-updater bridge.
   * check/download/install-now/get-state are renderer-invoke;
   * StateChanged is a main → renderer broadcast.
   */
  Updater: {
    /** invoke(): UpdateState — triggers an update check and returns the resulting state. */
    Check: 'updater:check',
    /** invoke(): UpdateState — starts downloading the available update. */
    Download: 'updater:download',
    /** invoke(): void — quits and installs the downloaded update. */
    InstallNow: 'updater:install-now',
    /** invoke(): UpdateState — returns the current updater state. */
    GetState: 'updater:get-state',
    /** Main → renderer broadcast: UpdateState whenever the updater state changes. */
    StateChanged: 'updater:state-changed'
  },

  /**
   * Custom protocol — vellum:// deep link routing.
   * Main broadcasts parsed DeepLink objects to the renderer after receiving
   * a protocol activation (cold launch, second-instance argv, or open-url).
   */
  Protocol: {
    /** Main → renderer broadcast: DeepLink after protocol activation. */
    DeepLink: 'protocol:deep-link'
  },

  /**
   * License validation + tier management.
   * getStatus / activate / deactivate are renderer-invoke;
   * StatusChanged is a main → renderer broadcast after any tier change.
   */
  License: {
    /** invoke(): LicenseStatus */
    GetStatus: 'license:get-status',
    /** invoke(token: string): { ok: true; payload: LicensePayload } | { ok: false; error: string } */
    Activate: 'license:activate',
    /** invoke(): LicenseStatus */
    Deactivate: 'license:deactivate',
    /** Main → renderer broadcast: LicenseStatus after activate / deactivate. */
    StatusChanged: 'license:status-changed'
  },

  /**
   * Signing this install in to a vellumcode.com account.
   *
   * start/cancel/signOut/getState are renderer-invoke; StateChanged is a
   * main → renderer broadcast carrying the whole AccountPhase, because the
   * sign-in finishes in a browser and the app has to hear about it without
   * being asked.
   */
  Account: {
    /** invoke(): AccountPhase — fetches codes, opens the browser, polls. */
    Start: 'account:start',
    /** invoke(): void — stop waiting for an approval. */
    Cancel: 'account:cancel',
    /** invoke(): void — forget the license on THIS machine only. */
    SignOut: 'account:sign-out',
    /** invoke(): AccountPhase */
    GetState: 'account:get-state',
    /** Main → renderer broadcast: AccountPhase. */
    StateChanged: 'account:state-changed'
  },

  /**
   * LLM audit log — privacy-focused append-only record of every outbound
   * LLM request. Stores only metadata and a sha256 of the prompt — never
   * prompt content. Renderer can list, clear, export, and subscribe to live
   * updates via the Recorded broadcast.
   */
  TaskPlans: {
    /** invoke(plan: TaskPlan): TaskPlan — validate, persist and start a reviewed plan. */
    Start: 'task-plans:start',
    /** invoke(): TaskPlan[] — every plan started on this machine. */
    List: 'task-plans:list',
    /** invoke(planId): { merged: number } — merge every finished step, parents first. */
    MergeAll: 'task-plans:merge-all',
  },
  ModelReport: {
    /** invoke(): ModelHabitRow[] — what the harness repaired, per model. */
    Habits: 'model-report:habits',
  },
  LLMAudit: {
    /** invoke(opts?: { limit?: number; sinceTs?: number }): AuditLLMRequest[] */
    List: 'llm-audit:list',
    /** invoke(): void — deletes llm-audit.jsonl. */
    Clear: 'llm-audit:clear',
    /** invoke(): string — JSON export of all records. */
    ExportJson: 'llm-audit:export-json',
    /** invoke(): string — CSV export of all records. */
    ExportCsv: 'llm-audit:export-csv',
    /** Main → renderer broadcast: AuditLLMRequest after each record() call. */
  },

  /**
   * Crash reporting — local JSONL log in userData, optional remote stub.
   * All four are renderer-invoke. There is no broadcast: this block used to
   * claim a `Reported` channel it never declared, which main sent as a string
   * literal and nothing listened for. Pulse reads the count on its own poll.
   */
  Crash: {
    /** invoke(report): CrashReport — persists a report and returns it with id/ts. */
    Record: 'crash:record',
    /** invoke(): CrashReport[] */
    List: 'crash:list',
    /** invoke(): void — deletes crashes.jsonl. */
    Clear: 'crash:clear',
    /** invoke({ report, endpoint }): { ok, error? } — stubbed remote send. */
  },

  /**
   * Permission mode — controls how aggressively the agent auto-approves tool calls.
   * GetMode / SetMode are renderer-invoke; ModeChanged is a main → renderer broadcast.
   */
  Permissions: {
    /** invoke(): PermissionMode — returns the current permission mode. */
    GetMode: 'permissions:get-mode',
    /** invoke(mode: PermissionMode): void — sets the active permission mode. */
    SetMode: 'permissions:set-mode',
    /** Main → renderer broadcast: PermissionMode after any mode change. */
    ModeChanged: 'permissions:mode-changed'
  },

  /**
   * Permission rules — fine-grained allow/deny overrides for tool invocations.
   * Two scopes: global (userData/permissions.json) and workspace (.vellum/permissions.json).
   * Workspace rules win on conflict; deny beats allow within the same source.
   */
  PermissionRules: {
    /** invoke(): PermissionRuleSet — returns both global and workspace rule lists. */
    GetAll: 'permission-rules:get-all',
    /** invoke(rules): void — persist global-scoped rules. */
    SaveGlobal: 'permission-rules:save-global',
    /** invoke(rules): void — persist workspace-scoped rules. */
    SaveWorkspace: 'permission-rules:save-workspace',
    /** Main → renderer broadcast: PermissionRuleSet after any save. */
    Changed: 'permission-rules:changed'
  },

  /**
   * Privacy — local-only egress gate, secret redaction settings.
   * get/save are invoke; changed is a main → renderer broadcast.
   */
  Privacy: {
    /** invoke(): PrivacySettings */
    Get: 'privacy:get',
    /** invoke(patch: Partial<PrivacySettings>): void */
    Save: 'privacy:save',
    /** Main → renderer broadcast: PrivacySettings after any save. */
    Changed: 'privacy:changed',
    /** invoke(text: string): RedactionResult — test redaction without saving. */
    TestRedact: 'privacy:test-redact',
  },

  /**
   * Plugin host — local plugin system (Phase 29A).
   * list/setEnabled/uninstall/install are invoke; Changed is a broadcast;
   * GetThemeFiles is invoke for CSS injection on boot.
   */
  Plugins: {
    /** invoke(): InstalledPlugin[] */
    List: 'plugins:list',
    /** invoke(id, enabled): void */
    SetEnabled: 'plugins:set-enabled',
    /** invoke(id): void */
    Uninstall: 'plugins:uninstall',
    /** invoke({ folderPath }): void — install from a local folder. */
    Install: 'plugins:install',
    /** Main → renderer broadcast: InstalledPlugin[] after any change. */
    Changed: 'plugins:changed',
    /** invoke(): string[] — absolute paths to enabled plugin theme CSS files. */
    GetThemeFiles: 'plugins:get-theme-files',
    /** invoke(): PluginCommandContribution[] — declarative slash commands
     *  contributed by every enabled plugin, flattened. */
    GetCommands: 'plugins:get-commands',
    /** invoke(): PluginToolContribution[] — declarative agent tools (v1.5). */
    /** invoke(): boolean — open the plugins directory in the OS file manager. */
    OpenFolder: 'plugins:open-folder',
  },

  /**
   * Plugin marketplace — browse & install from remote registry (Phase 29B).
   * fetch/refresh/install are invoke.
   */
  Marketplace: {
    /** invoke(): MarketplaceRegistry */
    Fetch: 'marketplace:fetch',
    /** invoke(): MarketplaceRegistry — bypass cache. */
    Refresh: 'marketplace:refresh',
    /** invoke(listing: MarketplaceListing): void — download, extract, install. */
    Install: 'marketplace:install',
  },

  /**
   * Org policy — enterprise fleet management (Phase 30A).
   * get returns the resolved policy + locks; reload re-reads from disk;
   * Changed is a main → renderer broadcast after any reload.
   */
  OrgPolicy: {
    /** invoke(): ResolvedOrgPolicy */
    Get: 'org-policy:get',
    /** invoke(): ResolvedOrgPolicy — re-reads from disk and returns fresh value. */
    Reload: 'org-policy:reload',
    /** Main → renderer broadcast: ResolvedOrgPolicy after any reload. */
    Changed: 'org-policy:changed',
  },

  /**
   * PR sidebar — renderer-callable GitHub CLI queries (Phase 26A).
   * All channels are renderer-invoke → main-handle.
   */
  Pr: {
    /** invoke(opts?: { state?: 'open'|'closed'|'all'; limit?: number }): GhPR[] */
    List: 'pr:list',
    /** invoke(numberOrUrl: number | string): GhPR */
    View: 'pr:view',
    /** invoke(number: number): string — unified diff text */
    Diff: 'pr:diff',
    /** invoke(number: number): { name: string; status: string; conclusion: string }[] */
    Checks: 'pr:checks',
    /** invoke(): boolean — true if gh CLI is installed */
    Available: 'pr:available',
    /** invoke(): string | null — currently-authenticated GH login, or null if gh isn't signed in. Cached. */
    CurrentUser: 'pr:current-user',
    /** invoke({ message }): { branch; hash; number; url } — commit everything
     *  (secret-gated), branch off main/master if needed, push, open draft PR. */
    Ship: 'pr:ship'
  },

  /**
   * Spend limits — daily/monthly token budget caps.
   * getStatus returns current usage + block state; setLimits persists new caps;
   * Changed is a broadcast after setLimits or after any new audit record.
   */
  Spend: {
    /** invoke(): SpendStatus */
    GetStatus: 'spend:get-status',
    /** invoke(patch: Partial<SpendLimits>): void */
    SetLimits: 'spend:set-limits',
    /** Main → renderer broadcast: SpendStatus after any change. */
    Changed: 'spend:changed',
    /** invoke(window: SpendWindow): SpendBreakdown */
    Breakdown: 'spend:breakdown',
    /** invoke(days: number): SpendDayPoint[] — UTC daily token-usage
     *  series for the last N days (capped at 90), empty buckets included. */
    DailySeries: 'spend:daily-series',
  },

  /**
   * Vellum Pulse — live operational dashboard snapshot.
   * GetSnapshot returns the current PulseSnapshot synchronously; Changed is
   * a debounced main → renderer broadcast fired whenever any feeder store
   * (spend / audit / git / lsp / watcher / background / chat) updates.
   */
  Pulse: {
    /** invoke(): PulseSnapshot */
    GetSnapshot: 'pulse:get-snapshot',
  },

  /**
   * Tool approval — non-edit tool calls that require explicit user sign-off
   * in 'ask' or 'accept-edits' permission modes (Bash, WebFetch, MCP, etc.).
   * Main broadcasts a Request; renderer responds via Response.
   */
  ToolApproval: {
    /** Main → renderer broadcast: ToolApprovalRequest. */
    Request: 'tool-approval:request',
    /** invoke from renderer: ToolApprovalDecision resolves the pending tool promise. */
    Response: 'tool-approval:response',
  },

  /**
   * Process-wide app settings (hardware acceleration, etc.). Settings here
   * apply to the Electron process itself rather than to chat / workspace
   * state, so they live separate from Settings UI fields backed by the
   * renderer-side settings store.
   */
  /**
   * The running install. Only main can answer this: `app.getVersion()` is a
   * main-process call, and the renderer had been carrying a hardcoded literal
   * instead — which is why About said v0.1.0 four minor versions later.
   */
  App: {
    /** invoke(): string — the app version, from the package the user is running. */
    Version: 'app:version',
  },

  AppSettings: {
    /** invoke(): AppSettings */
    Get: 'app-settings:get',
    /** invoke(patch: Partial<AppSettings>): AppSettings — returns merged settings */
    Set: 'app-settings:set',
  },

  /**
   * Terminal AI — natural-language command suggestions and error explainers
   * for the integrated terminal. Both ops use the fast-model resolver and
   * return a single text completion.
   */
  TerminalAI: {
    /** invoke(prompt, ctx?): string | null — proposes ONE shell command. */
    Suggest: 'terminal-ai:suggest',
    /** invoke(stderr, ctx?): string | null — explains an error in 2-4 lines. */
    Explain: 'terminal-ai:explain',
  },

  /**
   * VSIX extension loader — limited to themes, grammars, and snippets.
   * No extension host; pure data-file contributions only.
   */
  Extensions: {
    /** invoke(): InstalledExtension[] */
    List: 'extensions:list',
    /** invoke({ zipPath } | { zipData }): ExtensionInstallResult */
    Install: 'extensions:install',
    /** invoke(extensionId: string): ExtensionInstallResult — download from Open VSX. */
    InstallFromMarketplace: 'extensions:install-from-marketplace',
    /** invoke(): ExtensionImportSummary — bulk-import data-only extensions from a local VS Code install. */
    ImportFromVSCode: 'extensions:import-from-vscode',
    /** invoke(id: string): void */
    Uninstall: 'extensions:uninstall',
    /** invoke(id: string, enabled: boolean): void */
    SetEnabled: 'extensions:set-enabled',
    /** invoke(query: string): OpenVsxResult[] — search Open VSX registry. */
    SearchMarketplace: 'extensions:search-marketplace',
    /** invoke(): PreparedTheme[] — Monaco-ready theme data for all enabled extensions. */
    GetThemes: 'extensions:get-themes',
    /** Main → renderer broadcast: InstalledExtension[] after any change. */
    Changed: 'extensions:changed',
  },

  /**
   * Extension host — runs code-running VS Code extensions (those with a
   * `main` entry) in a Node utilityProcess. Renderer reads aggregate state
   * (activations / status-bar items / commands) and invokes contributed
   * commands; main broadcasts state + notifications.
   */

  /** System clipboard via Electron's native module (no focus/permission quirks). */
  Clipboard: {
    /** invoke(text: string): void */
    WriteText: 'clipboard:write-text',
    /** invoke(): string */
    ReadText: 'clipboard:read-text',
  },

  /**
   * Hub-mode projects — CRUD for the Project store persisted to
   * userData/projects.json. list/create/rename/delete are renderer-invoke;
   * Changed is a main → renderer broadcast after any mutation.
   */
  Projects: {
    /** invoke(): Project[] */
    List: 'projects:list',
    /** invoke(name: string, workspaceRoot: string | null): Project */
    Create: 'projects:create',
    /** invoke(id: string, name: string): void */
    Rename: 'projects:rename',
    /** invoke(id: string): void */
    Delete: 'projects:delete',
    /** Main → renderer broadcast: Project[] after any change. */
    Changed: 'projects:changed',
  },

  /**
   * Portable Git auto-installer (Windows only). Main downloads Git for
   * Windows on first launch when no system Git Bash is detected, so
   * agent commands have a `&&`-capable shell out of the box.
   */
  PortableGit: {
    /** invoke(): PortableGitStatus — current state snapshot. */
    Status: 'portable-git:status',
    /** invoke(): string | null — kicks off the install (idempotent) and
     *  returns the bash.exe path when done. */
    Install: 'portable-git:install',
    /** Main → renderer broadcast: PortableGitStatus on every state change. */
    Changed: 'portable-git:changed',
  },
  SettingsImport: {
    /** invoke(): ImportCandidate[] — adoptable config from another agent app. */
    Detect: 'settings-import:detect',
    /** invoke(ids: string[]): { applied: number } — migrate the chosen items. */
    Apply: 'settings-import:apply',
  },
} as const;
