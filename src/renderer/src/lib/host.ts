/**
 * Host bridge — typed wrapper around the Electron contextBridge API.
 *
 * `window.api` is exposed by src/preload/index.ts. This file is the only
 * place in the renderer that touches `window.api`; everywhere else uses
 * `host.send(...)` and `host.subscribe(...)`.
 *
 * The HostMessage / WebviewMessage types are kept here (not imported from
 * @shared) to avoid pulling Node-only types into the renderer bundle.
 */

import type { ModeId, ProviderId, AgentEvent } from './types';
import { unwrapIpcError } from './ipc-error';
import type { DeepLink, ImportCandidate, IntentGroupResult, PermissionMode, PermissionRule, PermissionRuleSet, Project, ExternalOpenResult } from '@shared/types';
import type {
  AccountPhase,
  AccountSnapshot,
  CrashReport,
  FileTreeEntry,
  EditorOpenedFile,
  DiffRequestPayload,
  DiffResponsePayload,
  TerminalCreateOpts,
  TerminalProfile,
  TerminalSessionMeta,
  TerminalOutputChunk,
  TerminalExitEvent,
  ContextBreakdown,
  CompactRequest,
  CompactResult,
  CompactProgress,
  MemoryEntry,
  MemoryIndex,
  RuleEntry,
  HookConfig,
  GhPR,
  GhCheckRun,
  HookEvent,
  HookExecutionResult,
  DiagnosticsRequestPayload,
  RailBrowserRequestPayload,
  RailBrowserResponsePayload,
  DiagnosticsResponsePayload,
  SearchOpts,
  SearchMatch,

  GitStatusSummary,
  GitConnection,
  OutgoingCommits,
  GhRepoSummary,
  McpCatalogEntry,
  McpToolSummary,
  LspLocation,
  LspHover,
  LspWorkspaceSymbol,
  LspMissingServerHint,
  ChatSession,
  ChatSearchHit,
  ApiServerStatus,
  HistoryTurn,
  RichContentBlock,
  BlameLineResult,
  SnippetEntry,
  IndexProgress,
  IndexStatus,
  EmbedderConfig,
  MCPServerConfig,
  MCPServerStatus,
  ProjectDNA,
  BrainStatus,
  BrainBuildEstimate,
  BrainBuildReport,
  SkillSummary,
  SkillEntry,
  SkillFrontmatter,
  ComposerRequestPayload,
  ComposerResponsePayload,
  BackgroundTaskSummary,
  BackgroundDispatchRequest,
  RemoteRunner,
  RemoteOutcome,
  RemoteFleet,
  RemoteTaskRequest,
  SubagentSummary,
  SnapshotSummary,
  RestoreOutcome,
  FileChangeSummary,
  DependencyGraph,
  FileAuthorship,
  VerifyConfig,
  VerifyResult,
  WatcherErrorEvent,
  ArchitectureConfig,
  ArchitectureLoaded,
  ArchRuleViolation,
  Recipe,
  WorkspaceSettings,
  UpdateState,
  PortableGitStatus,
  LicensePayload,
  LicenseStatus,
  PrivacySettings,
  RedactionResult,
  AuditLLMRequest,
  ModelHabitRow,
  TaskPlan,
  TaskPlanDraftResult,
  PendingLessons,
  InstalledPlugin,
  PluginCommandContribution,
  MarketplaceListing,
  MarketplaceRegistry,
  ResolvedOrgPolicy,
  SpendLimits,
  SpendStatus,
  SpendBreakdown,
  SpendWindow,
  SpendDayPoint,
  PulseSnapshot,
  AppSettings,
  ToolApprovalRequest,
  ToolApprovalDecision,
  InstalledExtension,
  ExtensionInstallResult,
  ExtensionImportSummary,
  OpenVsxResult,
  PreparedTheme,
  ClaudeMdLoaded,
} from '@shared/types';

// Shape of the contextBridge API exposed by src/preload/index.ts.
// Declared here as an interface to avoid importing Node-context code.
// Exported so the drift guard (src/api-contract.ts) can assert it stays a
// structural subset of the real preload bridge.
export interface VellumCodeApi {
  settingsImport: {
    detect(): Promise<ImportCandidate[]>;
    apply(ids: string[]): Promise<{ applied: number }>;
  };
  workspace: {
    openFolder(): Promise<string | null>;
    openAtPath(absPath: string): Promise<string | null>;
    closeRoot(): Promise<void>;
    attachRoot(): Promise<{ name: string; path: string } | null>;
    detachRoot(name: string): Promise<void>;
    listAttachedRoots(): Promise<Array<{ name: string; path: string }>>;
    getCurrent(): Promise<string | null>;
    recentFolders(): Promise<string[]>;
    /** Dependency names from the workspace package.json (@docs list). */
    dependencies(): Promise<string[]>;
    /** Root changed in main (e.g. the agent adopted the default folder). */
    onRootChanged(cb: (root: string | null, isScratch?: boolean) => void): () => void;
    getAllFiles(): Promise<{ path: string; name: string }[]>;
    search(opts: SearchOpts): Promise<SearchMatch[]>;
    getSettings(workspacePath: string): Promise<WorkspaceSettings>;
    saveSettings(workspacePath: string, patch: Partial<WorkspaceSettings>): Promise<WorkspaceSettings>;
    /** UI-driven FS ops — context menu, drag-drop, keyboard shortcuts. */
    fs: {
      createFile(relPath: string): Promise<void>;
      createDirectory(relPath: string): Promise<void>;
      rename(srcRel: string, dstRel: string): Promise<void>;
      delete(relPath: string): Promise<void>;
      copy(srcRel: string, dstRel: string): Promise<void>;
      revealInOS(relPath: string): Promise<void>;
    };
  };
  editor: {
    openFile(relPath: string): Promise<EditorOpenedFile>;
    saveFile(relPath: string, content: string): Promise<void>;
  };
  chat: {
    sendMessage(text: string): Promise<void>;
    sendRichMessage(blocks: RichContentBlock[]): Promise<void>;
    /** Queue a steering message while a turn runs; { queued: false } → send
     *  normally. Accepts plain text or RichContentBlock[] for attachments. */
    queueUserMessage(
      input: string | RichContentBlock[]
    ): Promise<{ queued: boolean; refused?: boolean }>;
    /** Drop all queued (not yet injected) steering messages. */
    cancelQueuedMessages(): Promise<{ cancelled: number }>;
    abort(): Promise<void>;
    /** `/btw`: a question about the active session, answered from its
     *  transcript by the fast model and written into nothing. */
    sideQuestion(question: string): Promise<import('@shared/types').SideAnswer>;
    draftTaskPlan(request: string): Promise<TaskPlanDraftResult>;
    reset(): Promise<void>;
    changeMode(mode: ModeId): Promise<void>;
    changeModel(provider: ProviderId, model: string): Promise<void>;
    onAgentEvent(cb: (event: AgentEvent, chatId?: string | null) => void): () => void;
    /** Truncate history at messageIndex, resubmit with newText. */
    editAndResubmit(messageIndex: number, newText: string): Promise<void>;
    /** Fork current chat through messageIndex; returns new chatId or null. */
    fork(throughMessageIndex: number): Promise<string | null>;
    /** Checkpoint rewind: restore files to a turn AND cut the transcript there. */
    rewindTo(userTurnIndex: number): Promise<import('@shared/types').CheckpointRewindResult>;
    /** Walk all persisted sessions for AI tool calls that touched filePath. */
    getAIAuthorshipForFile(filePath: string): Promise<FileAuthorship>;
  };
  fs: {
    saveFileDialog(defaultName: string, content: string): Promise<{ saved: boolean; filePath?: string }>;
  };
  secrets: {
    setKey(provider: ProviderId, key: string): Promise<boolean>;
    deleteKey(provider: ProviderId): Promise<boolean>;
    listConfigured(): Promise<ProviderId[]>;
    /** Workspace-scoped key variants — stored under workspace:<wid>:<provider>. */
    setWorkspaceKey(provider: ProviderId, key: string, workspacePath: string): Promise<boolean>;
    deleteWorkspaceKey(provider: ProviderId, workspacePath: string): Promise<boolean>;
    listWorkspaceKeys(workspacePath: string): Promise<ProviderId[]>;
  };
  models: {
    list(provider: ProviderId): Promise<ModelMetadataMsg[]>;
    validateKey(provider: ProviderId, key: string): Promise<{ valid: boolean; error?: string }>;
  };
  diff: {
    onRequest(cb: (req: DiffRequestPayload) => void): () => void;
    respond(response: DiffResponsePayload): Promise<void>;
    onExternalChange(cb: (payload: { id: string; path: string }) => void): () => void;
    refreshCurrent(id: string): Promise<void>;
  };
  toolApproval: {
    onRequest(cb: (req: ToolApprovalRequest) => void): () => void;
    respond(decision: ToolApprovalDecision): Promise<void>;
  };
  terminal: {
    create(opts?: TerminalCreateOpts): Promise<TerminalSessionMeta>;
    /** Reattach to a live session (renderer reload). Null when it's gone. */
    attach(id: string, cols?: number, rows?: number): Promise<TerminalSessionMeta | null>;
    list(): Promise<TerminalSessionMeta[]>;
    write(id: string, data: string): Promise<void>;
    resize(id: string, cols: number, rows: number): Promise<void>;
    dispose(id: string): Promise<void>;
    run(command: string, cwd?: string): Promise<{ id: string; code: number | null; output: string }>;
    onOutput(cb: (chunk: TerminalOutputChunk) => void): () => void;
    onExit(cb: (event: TerminalExitEvent) => void): () => void;
    listProfiles(): Promise<TerminalProfile[]>;
    saveProfile(profile: TerminalProfile): Promise<void>;
    deleteProfile(id: string): Promise<void>;
  };
  window: {
    minimize(): Promise<void>;
    maximizeToggle(): Promise<boolean>;
    close(): Promise<void>;
    isMaximized(): Promise<boolean>;
    firstRun(active: boolean): Promise<void>;
  };
  context: {
    getBreakdown(): Promise<ContextBreakdown>;
    compactNow(req: CompactRequest): Promise<CompactResult>;
    setSectionMuted(sectionId: string, muted: boolean): Promise<void>;
    onUsageUpdate(cb: (b: ContextBreakdown) => void): () => void;
    onCompactProgress(cb: (p: CompactProgress) => void): () => void;
    onCompactDone(cb: (r: CompactResult) => void): () => void;
  };
  memory: {
    list(): Promise<MemoryIndex>;
    get(id: string): Promise<MemoryEntry | null>;
    save(entry: Omit<MemoryEntry, 'createdAt' | 'updatedAt'>): Promise<MemoryEntry>;
    delete(id: string): Promise<void>;
    onChanged(cb: (idx: MemoryIndex) => void): () => void;
    onSuggestion(cb: (payload: { text: string }) => void): () => void;
  };
  rules: {
    list(): Promise<RuleEntry[]>;
    get(id: string): Promise<RuleEntry | null>;
    save(rule: Omit<RuleEntry, 'updatedAt' | 'active'>): Promise<RuleEntry>;
    delete(id: string): Promise<void>;
    onChanged(cb: (rules: RuleEntry[]) => void): () => void;
  };
  hooks: {
    list(): Promise<HookConfig[]>;
    get(id: string): Promise<HookConfig | null>;
    save(hook: Omit<HookConfig, 'id'> & { id?: string }): Promise<HookConfig>;
    delete(id: string): Promise<void>;
    dryRun(id: string, samplePayload: Record<string, unknown>): Promise<HookExecutionResult>;
    onChanged(cb: (hooks: HookConfig[]) => void): () => void;
    onFired(cb: (event: { event: HookEvent; result: HookExecutionResult; hookName: string }) => void): () => void;
  };
  screenshot: {
    read(absPath: string): Promise<string | null>;
  };
  railBrowser: {
    onRequest(cb: (req: RailBrowserRequestPayload) => void): () => void;
    respond(payload: RailBrowserResponsePayload): Promise<void>;
  };
  diagnostics: {
    onRequest(cb: (req: DiagnosticsRequestPayload) => void): () => void;
    respond(payload: DiagnosticsResponsePayload): Promise<void>;
    onPreflight(cb: (finding: { path: string; count: number; preview: string[] }) => void): () => void;
  };
  git: {
    getStatus(): Promise<GitStatusSummary | null>;
    onStatusUpdate(cb: (summary: GitStatusSummary | null) => void): () => void;
    blameLine(filePath: string, line: number): Promise<BlameLineResult | null>;
    /** Generate a Conventional Commit message from the staged diff.
     *  Throws if nothing is staged or no API key is configured. */
    generateCommitMessage(): Promise<string>;
    /** `git init` the open folder. Throws when it is already a repo. */
    initRepo(): Promise<void>;
    /** Create a branch (and checkout by default). Throws on invalid
     *  name or when no workspace is open. */
    createBranch(payload: { name: string; checkout?: boolean }): Promise<void>;
    /** Checkout an existing branch. Throws when no workspace is open. */
    checkout(name: string): Promise<void>;
    /** Local branches + the current one. Throws when no workspace is open. */
    branches(): Promise<{ current: string; branches: string[] }>;
    /** Discard a file's uncommitted changes. DESTRUCTIVE — confirm first. */
    discardFile(relPath: string): Promise<void>;
    /** Discard EVERY uncommitted change. DESTRUCTIVE — double-confirm. */
    discardAll(): Promise<void>;
    /** Stage one hunk (text starts at its @@ header). */
    stageHunk(payload: { path: string; hunk: string }): Promise<void>;
    /** Unstage one hunk. */
    unstageHunk(payload: { path: string; hunk: string }): Promise<void>;
    /** DESTRUCTIVE: undo one hunk on disk (reverse working-tree apply). */
    discardHunk(payload: { path: string; hunk: string }): Promise<void>;
    /** `git diff --cached` — the staged side. */
    getStagedDiff(): Promise<string>;
    /** Bare `git diff` — unstaged side only. */
    getUnstagedDiff(): Promise<string>;
    /** Stage a whole file (`git add -- <path>`). */
    stageFile(relPath: string): Promise<void>;
    /** Stage everything (`git add -A`). */
    stageAll(): Promise<void>;
    /** Unstage everything (`git reset`, working tree untouched). */
    unstageAll(): Promise<void>;
    /** Full `git diff HEAD` for the current workspace. Empty string = clean tree.
     *  Throws when no workspace is open. */
    getDiff(): Promise<string>;
    /** Working-tree diff clustered by intent (fast model). Null = nothing to
     *  group, no API key, or model failure — fall back to the raw diff. */
    groupDiffByIntent(): Promise<IntentGroupResult | null>;
    /** A file's content at HEAD (`git show HEAD:<rel>`). Empty string when the
     *  file is untracked / new. Used to seed the side-by-side diff editor. */
    getFileAtHead(filePath: string): Promise<string>;
    /** Stage all tracked changes (when addAll, default true) and commit
     *  locally. Pre-commit hooks still run; never pushes. */
    commit(payload: { message: string; addAll?: boolean }): Promise<{ hash: string; branch: string }>;
    /** Push the current branch to `remote` (default `origin`). Refuses
     *  main/master unless `force:true`; uses --force-with-lease when forced. */
    push(payload?: { remote?: string; force?: boolean }): Promise<{ branch: string; output: string }>;
    /** Pull the current branch. Throws when the working tree is dirty. */
    pull(payload?: { remote?: string; rebase?: boolean }): Promise<{ output: string }>;
    /** Fetch + prune; returns the gap it just learned about. */
    fetch(payload?: { remote?: string }): Promise<{ ahead: number; behind: number }>;
    /** Add a remote. Only https:// and git@ URLs are accepted. */
    addRemote(payload: { name: string; url: string }): Promise<void>;
    /** Commits this branch has and its upstream does not, newest first.
     *  `upstream: null` means the branch tracks nothing. */
    outgoing(limit?: number): Promise<OutgoingCommits>;
  };
  /** The wiring around the working tree: git binary, identity, remote, and
   *  GitHub credential — four failures the UI has to tell apart. */
  gitConnection: {
    status(force?: boolean): Promise<GitConnection>;
    setIdentity(payload: { name: string; email: string }): Promise<void>;
    onChanged(cb: (c: GitConnection) => void): () => void;
  };
  github: {
    /** Runs `gh auth login --web` in a terminal session the dock adopts. */
    login(): Promise<{ sessionId: string }>;
    logout(): Promise<void>;
    setToken(token: string): Promise<void>;
    hasToken(): Promise<boolean>;
    listRepos(limit?: number): Promise<GhRepoSummary[]>;
    clone(payload: { nameWithOwner: string; parentDir?: string }): Promise<string>;
    publish(payload: { name: string; private: boolean }): Promise<string>;
    defaultCloneDir(): Promise<string>;
  };
  mcpCatalog: {
    list(): Promise<McpCatalogEntry[]>;
    install(id: string): Promise<void>;
  };
  /** Local HTTP API server — Phase B "vellum serve". Read-only JSON
   *  endpoints on 127.0.0.1; started on demand. */
  apiServer: {
    status(): Promise<ApiServerStatus>;
    start(port?: number): Promise<ApiServerStatus>;
    stop(): Promise<ApiServerStatus>;
  };
  lsp: {
    workspaceSymbol(query: string): Promise<LspWorkspaceSymbol[]>;
    /** Subscribe to "missing language server" hints (Pyright not installed,
     *  gopls absent, etc). Returns unsubscribe fn. */
    onMissingServer(cb: (hint: LspMissingServerHint) => void): () => void;
  };
  /**
   * Chat session persistence — Worker A exposes this namespace via preload.
   * Declared here so the renderer can type-check against it without
   * importing Node-context preload code.
   *
   * Shape mirrors Worker A's SQLite-backed ChatSession (id, workspaceId,
   * title, created, updated, messageCount, provider?, model?, mode?).
   */
  chatSessions: {
    /** Returns all sessions for a workspace, most recently updated first. */
    list(workspaceId: string | null): Promise<ChatSession[]>;
    create(): Promise<ChatSession | null>;
    rename(id: string, title: string): Promise<void>;
    /** Message a live background session without switching to it. */
    sendTo(id: string, text: string): Promise<{ ok: boolean; queued: boolean; error?: string }>;
    /** Abort a running background session's turn without switching to it. */
    abortSession(id: string): Promise<{ ok: boolean; error?: string }>;
    /** Toggles a session's archived flag (hides it from the active lists). */
    setArchived(id: string, archived: boolean): Promise<void>;
    delete(id: string): Promise<void>;
    /** Switches the active session — main loads its turn history into chat store. */
    /** Binds the chat and says whether its turn is still running, with the
     *  one iteration the database has not recorded yet. */
    switch(id: string): Promise<{ running: boolean; partial: string }>;
    /** Uses the model to generate a title from first few turns. Returns null if persistence is uninitialised or history is empty. */
    generateTitle(id: string): Promise<string | null>;
    /** Serialises the session turns to Markdown and returns the string. */
    exportMarkdown(id: string): Promise<string>;
    /** Flat user/assistant text replay for sidebar session switching. */
    getHistory(id: string): Promise<HistoryTurn[]>;
    /** Persisted last-active chat id, or null if absent / deleted. */
    getLastActive(): Promise<string | null>;
    /** FTS5 search over messages.body across every session. */
    search(query: string, limit?: number): Promise<ChatSearchHit[]>;
    onChanged(cb: (session: ChatSession) => void): () => void;
    /** Main → renderer broadcast when a session is deleted (passes its id). */
    onRemoved(cb: (chatId: string) => void): () => void;
  };
  snippets: {
    list(): Promise<SnippetEntry[]>;
    save(entry: SnippetEntry): Promise<void>;
    delete(id: string): Promise<void>;
    onChanged(cb: (entries: SnippetEntry[]) => void): () => void;
  };
  index: {
    getStatus(): Promise<IndexStatus>;
    search(query: string, k?: number): Promise<string[]>;
    reindex(): Promise<void>;
    cancel(): Promise<void>;
    getSettings(): Promise<EmbedderConfig>;
    /** `null` clears the choice — the embedder follows the keys again. */
    setSettings(config: EmbedderConfig | null): Promise<void>;
    addDocs(url: string): Promise<{ chunks: number }>;
    listDocs(): Promise<Array<{ url: string; chunks: number }>>;
    removeDocs(url: string): Promise<void>;
    onProgress(cb: (progress: IndexProgress) => void): () => void;
    onError(cb: (message: string) => void): () => void;
  };
  mcp: {
    listServers(): Promise<MCPServerConfig[]>;
    saveServer(config: MCPServerConfig): Promise<void>;
    deleteServer(name: string): Promise<void>;
    restart(name: string): Promise<void>;
    /** Live state of every configured server. */
    statuses(): Promise<MCPServerStatus[]>;
    /** The tools currently bridged into the agent's registry, by server. */
    listTools(): Promise<McpToolSummary[]>;
    onStatusUpdate(cb: (status: MCPServerStatus) => void): () => void;
  };
  /** Project DNA — workspace structural fingerprint (Phase 15C). */
  /** Project brain — `.vellum/brain/*.md`, built on request. */
  brain: {
    status(): Promise<BrainStatus>;
    read(): Promise<import('@shared/types').BrainSectionView[]>;
    removeClaim(section: string, text: string): Promise<boolean>;
    addNote(section: 'pitfalls' | 'decisions', text: string, at?: { path: string; line: number }): Promise<number>;
    estimate(): Promise<BrainBuildEstimate>;
    build(): Promise<BrainBuildReport>;
    refresh(): Promise<{ reanchored: number; stale: number; cleared: number }>;
    onChanged(cb: (status: BrainStatus) => void): () => void;
    pendingLessons(): Promise<PendingLessons[]>;
    acceptLessons(taskId: string, indices: number[]): Promise<number>;
    onLessonsChanged(cb: () => void): () => void;
  };
  dna: {
    get(): Promise<ProjectDNA | null>;
    run(): Promise<void>;
    save(dna: ProjectDNA): Promise<void>;
    onChanged(cb: (dna: ProjectDNA) => void): () => void;
  };
  /** Skill engine — Phase 16A. */
  skills: {
    list(): Promise<SkillSummary[]>;
    get(id: string): Promise<SkillEntry | null>;
    save(id: string, frontmatter: SkillFrontmatter, body: string): Promise<void>;
    delete(id: string): Promise<void>;
    execute(skillId: string, args: Record<string, string>): Promise<string>;
    onChanged(cb: (summaries: SkillSummary[]) => void): () => void;
  };
  /** Agent profile CRUD — .vellum/agents/<name>.md files. */
  agents: {
    list(): Promise<import('@shared/types').AgentDef[]>;
    save(payload: import('@shared/types').AgentSavePayload): Promise<{ ok: boolean; error?: string }>;
    delete(name: string): Promise<{ ok: boolean; error?: string }>;
    onChanged(cb: (defs: import('@shared/types').AgentDef[]) => void): () => void;
  };
  /** Composer — multi-file structured agent edits (Phase 19). */
  composer: {
    onRequest(cb: (payload: ComposerRequestPayload) => void): () => void;
    respond(payload: ComposerResponsePayload): Promise<void>;
  };
  /** Remote runners — dispatch to another machine's vellum serve. */
  remote: {
    list(): Promise<RemoteRunner[]>;
    save(payload: { name: string; url: string; token: string }): Promise<void>;
    remove(name: string): Promise<void>;
    run(name: string, prompt: string): Promise<{ queued: boolean }>;
    /** Dispatch and follow the turn: subscribes to the runner's event
     *  stream BEFORE sending, then reads it to the end. */
    watch(name: string, prompt: string): Promise<RemoteOutcome>;
    /** Stop the turn in flight. False means nothing was running. */
    abort(name: string): Promise<{ aborted: boolean }>;
    peek(name: string): Promise<{ title: string; updated: number; messageCount: number; lastAssistant: string | null }>;
    /** Every runner's worktree tasks; a runner that cannot be read says why. */
    fleets(): Promise<RemoteFleet[]>;
    /** Start a worktree task on that runner; answers once it runs there. */
    sendTask(name: string, request: RemoteTaskRequest): Promise<BackgroundTaskSummary>;
    taskDiff(name: string, id: string): Promise<{ branch: string; shortstat: string; diff: string }>;
    taskAbort(name: string, id: string): Promise<{ aborted: boolean }>;
    /** Push the task's branch from the runner and open a PR; returns its URL. */
    taskOpenPr(name: string, id: string): Promise<string>;
    taskDiscard(name: string, id: string): Promise<void>;
    /** A task's transcript on that runner; polled while the task runs. */
    taskTranscript(name: string, chatId: string): Promise<import('@shared/types').HistoryTurn[]>;
    /** Ask a runner what it is before saving it; rejects with why it cannot be used. */
    probe(payload: { name: string; url: string; token: string }): Promise<import('@shared/types').RunnerProbe>;
    /** Fetch a finished task's branch from the runner into this repository. */
    taskBring(name: string, id: string): Promise<{ branch: string; commits: number }>;
    /** Write a finished task's changes into this repository's tree, uncommitted. */
    taskApply(name: string, id: string, files?: string[]): Promise<{ files: number }>;
    /** A note to a task running on that runner, read at its next step. */
    taskTell(name: string, id: string, text: string): Promise<void>;
    /** A failed or stopped task on that runner, asked for again the same way. */
    taskRetry(name: string, id: string): Promise<BackgroundTaskSummary>;
    /** Tidy that runner's worktrees and branches. */
    tidy(name: string): Promise<{ removed: number; kept: number }>;
    sentinelGet(name: string): Promise<import('@shared/types').SentinelView>;
    sentinelCall(name: string, call: import('@shared/types').RunnerSentinelCall): Promise<import('@shared/types').SentinelView>;
  };
  /** Welcome-screen suggested tasks (churn + git status templates). */
  suggestions: {
    get(): Promise<import('@shared/types').SuggestedTask[]>;
  };
  /** Background task manager — Phase 20B. */
  background: {
    list(): Promise<BackgroundTaskSummary[]>;
    dispatch(req: BackgroundDispatchRequest): Promise<BackgroundTaskSummary>;
    abort(id: string): Promise<void>;
    /** Write the task's changes into the working tree, uncommitted. */
    apply(id: string, files?: string[]): Promise<{ files: number }>;
    /** A note to a running task, read at its next step. */
    tell(id: string, text: string): Promise<void>;
    /** A failed or stopped task, asked for again the same way. */
    retry(id: string): Promise<BackgroundTaskSummary>;
    /** Drop the worktrees and branches nothing needs any more; rows stay. */
    tidy(): Promise<{ removed: number; kept: number }>;
    /** A shell in the task's worktree, for the terminal dock to adopt. */
    openTerminal(id: string): Promise<{ sessionId: string }>;
    /** Merge every task ready on its own, oldest first; stops at the first that will not. */
    mergeReady(): Promise<{ merged: number; stoppedAt?: { taskId: string; reason: string } }>;
    undoMerge(id: string): Promise<void>;
    /** The lane of an attempts race the model would keep, and why. */
    judgeAttempts(group: string): Promise<{ taskId: string; why: string }>;
    /** A question about a task's change, answered from its diff; nothing is changed. */
    askAboutTask(id: string, question: string): Promise<string>;
    /** A clicked OS notification about a task: open that task. */
    onOpenFromNotification(cb: (target: import('@shared/types').NotificationTarget) => void): () => void;
    /** Start the task's dev server in its worktree; answers its URL. */
    preview(id: string): Promise<import('@shared/types').TaskPreviewResult>;
    stopPreview(id: string): Promise<void>;
    merge(id: string): Promise<void>;
    diff(id: string): Promise<{ branch: string; shortstat: string; diff: string }>;
    /** Open a PR from a finished task's branch; returns the URL. */
    openPR(id: string): Promise<string>;
    /** Push a /fix-pr task's commits to its pull request's branch. */
    pushToPr(id: string): Promise<{ branch: string }>;
    /** Set aside a finished attempt: its worktree and branch are removed. */
    discard(id: string): Promise<void>;
    onUpdate(cb: (tasks: BackgroundTaskSummary[]) => void): () => void;
    onOutput(cb: (payload: { id: string; line: string }) => void): () => void;
  };
  automations: {
    list(): Promise<import('@shared/types').AutomationView[]>;
    save(draft: import('@shared/types').AutomationDraft): Promise<import('@shared/types').AutomationSaveResult>;
    remove(id: string): Promise<boolean>;
    setEnabled(id: string, enabled: boolean): Promise<import('@shared/types').AutomationView | null>;
    runNow(id: string): Promise<import('@shared/types').AutomationView | null>;
    onChanged(cb: () => void): () => void;
  };
  /** The repository sentinel — a standing goal and its proposals. */
  sentinel: {
    get(): Promise<import('@shared/types').SentinelView>;
    save(config: Partial<import('@shared/types').SentinelConfig>): Promise<import('@shared/types').SentinelSaveResult>;
    patrolNow(): Promise<import('@shared/types').SentinelView>;
    goalIdeas(): Promise<import('@shared/types').SentinelGoalIdea[]>;
    history(): Promise<import('@shared/types').SentinelProposal[]>;
    rest(rest: boolean): Promise<import('@shared/types').SentinelView>;
    start(id: string, edit?: import('@shared/types').SentinelProposalEdit): Promise<import('@shared/types').SentinelView>;
    send(id: string, runner: string, edit?: import('@shared/types').SentinelProposalEdit): Promise<import('@shared/types').SentinelView>;
    dismiss(id: string, reason: import('@shared/types').SentinelDismissReason): Promise<import('@shared/types').SentinelView>;
    unmute(source: import('@shared/types').SentinelSource): Promise<import('@shared/types').SentinelView>;
    onChanged(cb: (view: import('@shared/types').SentinelView) => void): () => void;
  };
  /** Subagent dispatch — Phase 14D. */
  subagents: {
    list(): Promise<SubagentSummary[]>;
    abort(id: string): Promise<void>;
    onUpdate(cb: (summaries: SubagentSummary[]) => void): () => void;
    onEvent(cb: (payload: { subagentId: string; event: AgentEvent }) => void): () => void;
  };
  /** Snapshots — Phase 22A/B. Per-turn workspace state for temporal rewind. */
  snapshots: {
    list(chatId: string): Promise<SnapshotSummary[]>;
    get(id: string): Promise<SnapshotSummary | null>;
    capture(chatId: string): Promise<SnapshotSummary>;
    restore(snapshotId: string): Promise<RestoreOutcome>;
    compare(snapshotIdA: string, snapshotIdB: string): Promise<FileChangeSummary[]>;
  };
  /** Dependency graph — Phase 23A. Import-based codebase map. */
  graph: {
    get(): Promise<DependencyGraph | null>;
    build(): Promise<void>;
    onUpdated(cb: (graph: DependencyGraph | null) => void): () => void;
  };
  /** Staged verification — Phase 24A. */
  verify: {
    onTurnCheck(
      cb: (p: { stage: string; errorCount: number | null; chatId: string | null }) => void
    ): () => void;
    run(filePathContext?: string[]): Promise<VerifyResult[]>;
    cancel(): Promise<void>;
    getConfig(): Promise<VerifyConfig>;
    setConfig(config: VerifyConfig): Promise<void>;
    onStageUpdate(cb: (result: VerifyResult) => void): () => void;
    /** Phase 24B — pre-commit checklist broadcast. */
    /** Phase 24B — resolve the pending pre-commit checklist tool call. */
  };
  /** Build watcher — Phase 24B. */
  watcher: {
    onErrorDetected(cb: (event: WatcherErrorEvent) => void): () => void;
  };
  /** Audit trail — Phase 25B. */
  audit: {
    exportSession(sessionId?: string): Promise<string>;
    saveAs(sessionId?: string): Promise<{ saved: boolean; filePath?: string }>;
  };
  /** Architecture rules engine — Phase 25A. */
  architecture: {
    getConfig(): Promise<ArchitectureLoaded>;
    setConfig(config: ArchitectureConfig): Promise<void>;
    validate(paths?: string[]): Promise<ArchRuleViolation[]>;
    onChanged(cb: (loaded: ArchitectureLoaded) => void): () => void;
  };
  /** GitHub Pull Requests — Phase 26B. Backed by gh CLI. */
  pr: {
    available(): Promise<boolean>;
    ship(payload: { message: string }): Promise<{ branch: string; hash: string; number: number; url: string }>;
    list(opts?: { state?: 'open' | 'closed' | 'all'; limit?: number }): Promise<GhPR[]>;
    view(numberOrUrl: number | string): Promise<GhPR>;
    diff(number: number): Promise<string>;
    checks(number: number): Promise<GhCheckRun[]>;
    currentUser(): Promise<string | null>;
  };
  /** Recipes — multi-step agent workflows (Phase 27A). */
  recipes: {
    list(): Promise<Recipe[]>;
    get(id: string): Promise<Recipe | null>;
    save(recipe: Omit<Recipe, 'createdAt' | 'updatedAt'>): Promise<Recipe>;
    delete(id: string): Promise<void>;
  };
  /** Auto-updater bridge — electron-updater. */
  updater: {
    check(): Promise<UpdateState>;
    download(): Promise<UpdateState>;
    installNow(): Promise<void>;
    getState(): Promise<UpdateState>;
    onStateChanged(cb: (state: UpdateState) => void): () => void;
  };
  /** Portable Git auto-installer (Windows) — bash shell for the agent terminal. */
  portableGit: {
    status(): Promise<PortableGitStatus>;
    install(): Promise<PortableGitStatus>;
    onChanged(cb: (status: PortableGitStatus) => void): () => void;
  };
  /** Custom protocol — vellum:// deep link activation events. */
  protocol: {
    onDeepLink(cb: (link: DeepLink) => void): () => void;
  };
  /** License validation + tier management. */
  license: {
    getStatus(): Promise<LicenseStatus>;
    activate(token: string): Promise<{ ok: true; payload: LicensePayload } | { ok: false; error: string }>;
    deactivate(): Promise<LicenseStatus>;
    onStatusChanged(cb: (status: LicenseStatus) => void): () => void;
  };
  /** Signing this install in to a vellumcode.com account. Optional: the agent
   *  works identically signed out, on the user's own provider keys. */
  account: {
    start(): Promise<AccountPhase>;
    cancel(): Promise<void>;
    signOut(): Promise<void>;
    getState(): Promise<AccountSnapshot>;
    onStateChanged(cb: (snapshot: AccountSnapshot) => void): () => void;
  };
  /** Crash reporting — local-first JSONL log with optional remote stub. */
  crash: {
    record(report: Omit<CrashReport, 'id' | 'ts'>): Promise<CrashReport>;
    list(): Promise<CrashReport[]>;
    clear(): Promise<void>;
  };
  /** Permission modes — agent tool-approval policy. */
  permissions: {
    getMode(): Promise<PermissionMode>;
    /** Answers with the mode now in force — not the one asked for, which
     *  an org policy can refuse. */
    setMode(mode: PermissionMode): Promise<PermissionMode>;
    onModeChanged(cb: (mode: PermissionMode) => void): () => void;
  };
  /** Permission rules — fine-grained allow/deny overrides for tool invocations. */
  permissionRules: {
    getAll(): Promise<PermissionRuleSet>;
    saveGlobal(rules: Array<Omit<PermissionRule, 'source'>>): Promise<void>;
    saveWorkspace(rules: Array<Omit<PermissionRule, 'source'>>): Promise<void>;
    onChanged(cb: (ruleSet: PermissionRuleSet) => void): () => void;
  };
  /** Privacy — local-only egress gate and secret redaction. */
  privacy: {
    get(): Promise<PrivacySettings>;
    save(patch: Partial<PrivacySettings>): Promise<void>;
    onChanged(cb: (settings: PrivacySettings) => void): () => void;
    testRedact(text: string): Promise<RedactionResult>;
  };
  /** LLM audit log — privacy-focused record of every outbound LLM request. */
  taskPlans: {
    start(plan: TaskPlan): Promise<TaskPlan>;
    list(): Promise<TaskPlan[]>;
    mergeAll(planId: string): Promise<{ merged: number }>;
  };
  modelReport: {
    habits(): Promise<ModelHabitRow[]>;
  };
  llmAudit: {
    list(opts?: { limit?: number; sinceTs?: number }): Promise<AuditLLMRequest[]>;
    clear(): Promise<void>;
    exportJson(): Promise<string>;
    exportCsv(): Promise<string>;
  };
  /** Plugin host — Phase 29A. Installed plugin list + enable/disable/uninstall. */
  plugins: {
    list(): Promise<InstalledPlugin[]>;
    setEnabled(id: string, enabled: boolean): Promise<void>;
    uninstall(id: string): Promise<void>;
    /**
     * Install a plugin from a local folder, a zip file path, or an in-memory
     * ArrayBuffer. Returns { ok } so callers can show a toast on failure.
     */
    install(opts: {
      folderPath?: string;
      zipPath?: string;
      zipData?: ArrayBuffer;
    }): Promise<{ ok: boolean; error?: string }>;
    getThemeFiles(): Promise<string[]>;
    /** Declarative slash commands contributed by enabled plugins. */
    getCommands(): Promise<PluginCommandContribution[]>;
    /** Open the plugins folder in the OS file manager. Resolves false on failure. */
    openFolder(): Promise<boolean>;
    onChanged(cb: (plugins: InstalledPlugin[]) => void): () => void;
  };
  /** Plugin marketplace — remote registry browser + tarball install pipeline. */
  marketplace: {
    fetch(opts?: { force?: boolean }): Promise<MarketplaceRegistry>;
    refresh(): Promise<MarketplaceRegistry>;
    install(listing: MarketplaceListing): Promise<void>;
  };
  /** Org policy — enterprise fleet management (Phase 30A). */
  orgPolicy: {
    get(): Promise<ResolvedOrgPolicy>;
    reload(): Promise<ResolvedOrgPolicy>;
    onChanged(cb: (policy: ResolvedOrgPolicy) => void): () => void;
  };
  /** Spend limits — daily/monthly token budget caps. */
  spend: {
    getStatus(): Promise<SpendStatus>;
    setLimits(patch: Partial<SpendLimits>): Promise<void>;
    onChanged(cb: (status: SpendStatus) => void): () => void;
    breakdown(spendWindow: SpendWindow): Promise<SpendBreakdown>;
    /** Daily UTC token-usage series; empty buckets included so sparkline
     *  rendering doesn't need separate gap handling. Days capped at 90. */
    dailySeries(days: number): Promise<SpendDayPoint[]>;
  };
  /** Vellum Pulse — live operational dashboard snapshot. */
  pulse: {
    getSnapshot(): Promise<PulseSnapshot>;
  };
  /** The running install. */
  app: {
    version(): Promise<string>;
  };
  /** Process-wide app settings (hardware acceleration, etc.). */
  appSettings: {
    get(): Promise<AppSettings>;
    set(patch: Partial<AppSettings>): Promise<AppSettings>;
  };
  /** Passive agent-browser views for the tool rail. */
  /** Chat code-block "Apply" — routes through the diff-approval queue. */
  snippet: {
    apply(path: string, content: string): Promise<{ applied: boolean; noop?: boolean }>;
  };
  /** Live preview — dev-server URLs for the rail's Preview tab. */
  preview: {
    devServers(): Promise<string[]>;
    reportState(state: { url: string | null; errors: string[] }): void;
    openExternal(url: string): Promise<ExternalOpenResult>;
  };
  /** UI shell controls. setZoomFactor scales the whole interface (Font Size). */
  ui: {
    setZoomFactor(factor: number): void;
  };
  /** Terminal AI — NL → command + stderr → explanation. */
  terminalAI: {
    suggest(prompt: string, ctx?: { cwd?: string; history?: string[] }): Promise<string | null>;
    explain(stderr: string, ctx?: { command?: string; cwd?: string }): Promise<string | null>;
  };
  /** VSIX extension loader — themes / grammars / snippets only. */
  extensions: {
    list(): Promise<InstalledExtension[]>;
    install(opts: { zipPath?: string; zipData?: ArrayBuffer }): Promise<ExtensionInstallResult>;
    installFromMarketplace(extensionId: string): Promise<ExtensionInstallResult>;
    importFromVSCode(): Promise<ExtensionImportSummary>;
    uninstall(id: string): Promise<void>;
    setEnabled(id: string, enabled: boolean): Promise<void>;
    searchMarketplace(query: string): Promise<OpenVsxResult[]>;
    getThemes(): Promise<PreparedTheme[]>;
    onChanged(cb: (extensions: InstalledExtension[]) => void): () => void;
  };
  /** System clipboard via Electron's native module. */
  clipboard: {
    writeText(text: string): Promise<void>;
    readText(): Promise<string>;
  };
  /** Extension host — code-running extensions (Discord Rich Presence, etc.). */
  /** Hub-mode projects — CRUD + change subscription. */
  projects: {
    list(): Promise<Project[]>;
    /** null when main refused the folder — a session sandbox is not a repo. */
    create(name: string, workspaceRoot: string | null): Promise<Project | null>;
    rename(id: string, name: string): Promise<void>;
    /** Resolves with the number of chats deleted alongside the project. */
    delete(id: string): Promise<number>;
    onChanged(cb: (projects: Project[]) => void): () => void;
  };
  /** CLAUDE.md cascade inspector — debug surface for the loaded fragment list. */
  claudemd: {
    getLoaded(): Promise<ClaudeMdLoaded>;
    onChanged(cb: (loaded: ClaudeMdLoaded) => void): () => void;
  };
}

export type HostMessage =
  | { type: 'init'; state: InitState }
  | { type: 'agent-event'; event: AgentEvent; chatId?: string | null }
  | { type: 'state-patch'; patch: Partial<UiState> }
  | { type: 'configured-providers'; providers: ProviderId[] }
  | { type: 'models-list'; provider: ProviderId; models: ModelMetadataMsg[] }
  | { type: 'toast'; tone: 'info' | 'success' | 'error'; message: string };

// The shared definitions, not second copies of them. host.ts is the
// renderer's hand-written mirror of the preload bridge, which is a place a
// duplicate hides especially well: both sides compile, and the file's whole
// job is to be typed by hand.
export type { ModelMetadataMsg, InitState, UiState } from '@shared/types';
import type { ModelMetadataMsg, InitState, UiState } from '@shared/types';

declare global {
  interface Window {
    api: VellumCodeApi;
  }
}

class Host {
  private listeners = new Set<(msg: HostMessage) => void>();
  private unsubAgentEvents: (() => void) | null = null;

  constructor() {
    if (typeof window !== 'undefined' && window.api) {
      this.unsubAgentEvents = window.api.chat.onAgentEvent((event, chatId) => {
        this.dispatch({ type: 'agent-event', event, chatId });
      });
    }
  }

  private dispatch(msg: HostMessage): void {
    for (const fn of this.listeners) {
      try { fn(msg); } catch { /* listener errors don't break the bus */ }
    }
  }

  send(msg: RendererAction): void {
    if (typeof window === 'undefined' || !window.api) return;
    const api = window.api;
    switch (msg.type) {
      case 'send-message':
        void api.chat.sendMessage(msg.text);
        break;
      case 'send-rich-message':
        void api.chat.sendRichMessage(msg.blocks);
        break;
      case 'abort':
        void api.chat.abort();
        break;
      case 'reset-chat':
        void api.chat.reset();
        break;
      case 'change-mode':
        void api.chat.changeMode(msg.mode);
        break;
      case 'change-model':
        // The handler REFUSES a model an org policy forbids, and this is
        // the path the pickers take — a bare `void` would lose the reason
        // as an unhandled rejection while the picker showed the switch as
        // done. `/model` has had its own catch all along.
        void api.chat.changeModel(msg.provider, msg.model).catch((err: unknown) => {
          this.dispatch({ type: 'toast', tone: 'error', message: unwrapIpcError(err) });
        });
        break;
      case 'set-api-key':
        void api.secrets.setKey(msg.provider, msg.key).then(async () => {
          const providers = await api.secrets.listConfigured();
          this.dispatch({ type: 'configured-providers', providers });
          this.dispatch({
            type: 'toast',
            tone: 'success',
            message: `${msg.provider} API key saved.`
          });
        });
        break;
      case 'delete-api-key':
        void api.secrets.deleteKey(msg.provider).then(async () => {
          const providers = await api.secrets.listConfigured();
          this.dispatch({ type: 'configured-providers', providers });
          this.dispatch({
            type: 'toast',
            tone: 'info',
            message: `${msg.provider} API key removed.`
          });
        });
        break;
      case 'list-models':
        void api.models.list(msg.provider).then((models) => {
          this.dispatch({ type: 'models-list', provider: msg.provider, models });
        });
        break;
      case 'request-init':
        void this.bootstrap();
        break;
      case 'open-folder':
        void api.workspace.openFolder().then((root) => {
          if (root) {
            this.dispatch({
              type: 'state-patch',
              patch: { workspaceRoot: root }
            });
          }
        });
        break;
      case 'open-external':
        // In Electron the shell.openExternal is handled by main via
        // webContents.setWindowOpenHandler; we open via a link element
        // as a fallback, or could add a dedicated IPC channel in phase 2.
        window.open(msg.url, '_blank');
        break;
    }
  }

  private async bootstrap(): Promise<void> {
    if (typeof window === 'undefined' || !window.api) return;
    const api = window.api;
    // Read persisted provider/model from AppSettings so the user's last
    // choice survives an app restart. Falls back to the historical default
    // (anthropic + sonnet-4-6) when nothing is persisted yet.
    const [configuredProviders, workspaceRoot, settings, version] = await Promise.all([
      api.secrets.listConfigured(),
      api.workspace.getCurrent(),
      api.appSettings.get().catch(() => null),
      // This was the string '0.1.0', written here when that was true and never
      // touched again: About went on reporting it through 0.2, 0.3 and 0.4
      // (user screenshot 2026-09-15). A version is a fact about the running
      // package, so it comes from the process that can read the package.
      api.app.version().catch(() => '')
    ]);
    this.dispatch({
      type: 'init',
      state: {
        mode: 'agent',
        provider: (settings?.lastProvider as ProviderId) ?? 'anthropic',
        model: settings?.lastModel ?? 'claude-sonnet-4-6',
        configuredProviders,
        workspaceRoot,
        busy: false,
        version
      }
    });
  }

  subscribe(fn: (msg: HostMessage) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

/** Actions the renderer sends to main. */
export type RendererAction =
  | { type: 'send-message'; text: string }
  | { type: 'send-rich-message'; blocks: RichContentBlock[] }
  | { type: 'abort' }
  | { type: 'reset-chat' }
  | { type: 'change-mode'; mode: ModeId }
  | { type: 'change-model'; provider: ProviderId; model: string }
  | { type: 'set-api-key'; provider: ProviderId; key: string }
  | { type: 'delete-api-key'; provider: ProviderId }
  | { type: 'list-models'; provider: ProviderId }
  | { type: 'request-init' }
  | { type: 'open-folder' }
  | { type: 'open-external'; url: string };

export const host = new Host();
