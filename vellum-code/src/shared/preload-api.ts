/**
 * Single source of truth for the `window.api` shape exposed by
 * `src/preload/index.ts`. Both processes type against this:
 *
 * - **Preload** declares `export const api: VellumCodeApi = { ... }` —
 *   any missing or mis-typed method is a compile error.
 * - **Renderer** types `window.api` against this same interface via
 *   `declare global { interface Window { api: VellumCodeApi } }` in
 *   `renderer/src/lib/host.ts`.
 *
 * This file MUST be pure types — no runtime imports, no Electron
 * references. The renderer bundle never pulls Node/Electron code.
 */

import type {
  AgentDef,
  AgentEvent,
  AgentSavePayload,
  AIAuthorshipEntry,
  ApiServerStatus,
  AppSettings,
  ArchitectureConfig,
  ArchRuleViolation,
  AuditLLMRequest,
  BackgroundDispatchRequest,
  BackgroundTaskSummary,
  BlameLineResult,
  Breakpoint,
  ChatSearchHit,
  ChatSession,
  ClaudeMdLoaded,
  CodebaseRetrievalEvent,
  CompactProgress,
  CompactRequest,
  CompactResult,
  ComposerRequestPayload,
  ComposerResponsePayload,
  ConsensusResult,
  ContextBreakdown,
  CrashReport,
  DebateConfig,
  DebateResult,
  DebateRound,
  DebugAdapterHint,
  DebugBreakpointEvent,
  DebugFrame,
  DebugOutputEvent,
  DebugScope,
  DebugSessionState,
  DebugThread,
  DebugVariable,
  DeepLink,
  DependencyGraph,
  DiagnosticsRequestPayload,
  DiagnosticsResponsePayload,
  DiffRequestPayload,
  DiffResponsePayload,
  EditorOpenedFile,
  EmbedderConfig,
  ExtensionInstallResult,
  FileChangeSummary,
  FileCoverage,
  FileTreeEntry,
  GhPR,
  GitStatusSummary,
  HistoryTurn,
  HookConfig,
  HookEvent,
  HookExecutionResult,
  IndexProgress,
  IndexStatus,
  InlineEditRequest,
  InlineEditResponse,
  InstalledExtension,
  InstalledPlugin,
  LaunchConfig,
  LicensePayload,
  LicenseStatus,
  LspHover,
  LspLocation,
  LspMissingServerHint,
  LspNavTreeNode,
  LspRenameLocation,
  LspWorkspaceSymbol,
  MarketplaceListing,
  MarketplaceRegistry,
  MCPServerConfig,
  MCPServerStatus,
  MemoryEntry,
  MemoryIndex,
  ModelMetadataMsg,
  ModeId,
  OpenVsxResult,
  PermissionMode,
  PermissionRule,
  PermissionRuleSet,
  PluginCommandContribution,
  PreCommitChecklistPayload,
  PreCommitChecklistResponse,
  PreparedTheme,
  PrivacySettings,
  Project,
  ProjectDNA,
  ProviderId,
  PulseSnapshot,
  Recipe,
  RedactionResult,
  ResolvedOrgPolicy,
  RichContentBlock,
  RuleEntry,
  SearchMatch,
  SearchOpts,
  SecurityAgentDefinition,
  SecurityRunRequest,
  SkillEntry,
  SkillFrontmatter,
  SkillSummary,
  SnapshotSummary,
  SnippetEntry,
  SpendBreakdown,
  SpendDayPoint,
  SpendLimits,
  SpendStatus,
  SpendWindow,
  SubagentSummary,
  TabConfig,
  TabRequest,
  TabResponse,
  TerminalCreateOpts,
  TerminalExitEvent,
  TerminalOutputChunk,
  TerminalProfile,
  TerminalSessionMeta,
  ToolApprovalDecision,
  ToolApprovalRequest,
  UpdateState,
  VerifyConfig,
  VerifyResult,
  WatcherErrorEvent,
  WorkspaceSettings,
} from './types';

/** Shape of the `window.api` bridge exposed via Electron contextBridge. */
export interface VellumCodeApi {
  workspace: {
    openFolder(): Promise<string | null>;
    openAtPath(absPath: string): Promise<string | null>;
    getCurrent(): Promise<string | null>;
    recentFolders(): Promise<string[]>;
    listFiles(relPath: string, recursive: boolean): Promise<FileTreeEntry[]>;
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
    /** Subscribe to agent-driven focus-file broadcasts. */
    onFocus(cb: (req: { path: string; line?: number }) => void): () => void;
  };
  chat: {
    sendMessage(text: string): Promise<void>;
    sendRichMessage(blocks: RichContentBlock[]): Promise<void>;
    abort(): Promise<void>;
    reset(): Promise<void>;
    changeMode(mode: ModeId): Promise<void>;
    changeModel(provider: ProviderId, model: string): Promise<void>;
    onAgentEvent(cb: (event: AgentEvent) => void): () => void;
    /** Truncate history at messageIndex, resubmit with newText. */
    editAndResubmit(messageIndex: number, newText: string): Promise<void>;
    /** Fork current chat through messageIndex; returns new chatId or null. */
    fork(throughMessageIndex: number): Promise<string | null>;
    /** Walk all persisted sessions for AI tool calls that touched filePath. */
    getAIAuthorshipForFile(filePath: string): Promise<AIAuthorshipEntry[]>;
    onCodebaseRetrieved(cb: (event: CodebaseRetrievalEvent) => void): () => void;
  };
  fs: {
    saveFileDialog(defaultName: string, content: string): Promise<{ saved: boolean; filePath?: string }>;
  };
  secrets: {
    getKey(provider: ProviderId): Promise<string | null>;
    setKey(provider: ProviderId, key: string): Promise<boolean>;
    deleteKey(provider: ProviderId): Promise<boolean>;
    listConfigured(): Promise<ProviderId[]>;
    getGeneric(key: string): Promise<string | null>;
    setGeneric(key: string, value: string): Promise<boolean>;
    deleteGeneric(key: string): Promise<boolean>;
    /** Workspace-scoped key variants — stored under workspace:<wid>:<provider>. */
    getWorkspaceKey(provider: ProviderId, workspacePath: string): Promise<string | null>;
    setWorkspaceKey(provider: ProviderId, key: string, workspacePath: string): Promise<boolean>;
    deleteWorkspaceKey(provider: ProviderId, workspacePath: string): Promise<boolean>;
    listWorkspaceKeys(workspacePath: string): Promise<ProviderId[]>;
  };
  models: {
    list(provider: ProviderId): Promise<ModelMetadataMsg[]>;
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
  diagnostics: {
    onRequest(cb: (req: DiagnosticsRequestPayload) => void): () => void;
    respond(payload: DiagnosticsResponsePayload): Promise<void>;
  };
  git: {
    getStatus(): Promise<GitStatusSummary | null>;
    onStatusUpdate(cb: (summary: GitStatusSummary | null) => void): () => void;
    blameLine(filePath: string, line: number): Promise<BlameLineResult | null>;
    generateCommitMessage(): Promise<string>;
    createBranch(payload: { name: string; checkout?: boolean }): Promise<void>;
    checkout(name: string): Promise<void>;
    getDiff(): Promise<string>;
    commit(payload: { message: string; addAll?: boolean }): Promise<{ hash: string; branch: string }>;
    push(payload?: { remote?: string; force?: boolean }): Promise<{ branch: string; output: string }>;
  };
  apiServer: {
    status(): Promise<ApiServerStatus>;
    start(port?: number): Promise<ApiServerStatus>;
    stop(): Promise<ApiServerStatus>;
  };
  lsp: {
    definition(filePath: string, line: number, col: number): Promise<LspLocation[]>;
    references(filePath: string, line: number, col: number): Promise<LspLocation[]>;
    hover(filePath: string, line: number, col: number): Promise<LspHover | null>;
    rename(filePath: string, line: number, col: number, newName: string): Promise<LspRenameLocation[]>;
    workspaceSymbol(query: string): Promise<LspWorkspaceSymbol[]>;
    navTree(filePath: string): Promise<LspNavTreeNode | null>;
    onMissingServer(cb: (hint: LspMissingServerHint) => void): () => void;
  };
  chatSessions: {
    list(workspaceId: string | null): Promise<ChatSession[]>;
    create(workspaceId: string): Promise<ChatSession | null>;
    rename(id: string, title: string): Promise<ChatSession | null>;
    setArchived(id: string, archived: boolean): Promise<void>;
    delete(id: string): Promise<void>;
    switch(id: string): Promise<void>;
    generateTitle(id: string): Promise<string | null>;
    exportMarkdown(id: string): Promise<string>;
    getHistory(id: string): Promise<HistoryTurn[]>;
    getLastActive(): Promise<string | null>;
    search(query: string, limit?: number): Promise<ChatSearchHit[]>;
    onChanged(cb: (session: ChatSession) => void): () => void;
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
    reindex(): Promise<void>;
    cancel(): Promise<void>;
    getSettings(): Promise<EmbedderConfig>;
    setSettings(config: EmbedderConfig): Promise<void>;
    onProgress(cb: (progress: IndexProgress) => void): () => void;
    onError(cb: (message: string) => void): () => void;
  };
  mcp: {
    listServers(): Promise<MCPServerConfig[]>;
    saveServer(config: MCPServerConfig): Promise<void>;
    deleteServer(name: string): Promise<void>;
    start(name: string): Promise<void>;
    stop(name: string): Promise<void>;
    restart(name: string): Promise<void>;
    onStatusUpdate(cb: (status: MCPServerStatus) => void): () => void;
  };
  dna: {
    get(): Promise<ProjectDNA | null>;
    run(): Promise<void>;
    save(dna: ProjectDNA): Promise<void>;
    onChanged(cb: (dna: ProjectDNA) => void): () => void;
  };
  skills: {
    list(): Promise<SkillSummary[]>;
    get(id: string): Promise<SkillEntry | null>;
    save(id: string, frontmatter: SkillFrontmatter, body: string): Promise<void>;
    delete(id: string): Promise<void>;
    execute(skillId: string, args: Record<string, string>): Promise<string>;
    onChanged(cb: (summaries: SkillSummary[]) => void): () => void;
  };
  agents: {
    list(): Promise<AgentDef[]>;
    save(payload: AgentSavePayload): Promise<{ ok: boolean; error?: string }>;
    delete(name: string): Promise<{ ok: boolean; error?: string }>;
    onChanged(cb: (defs: AgentDef[]) => void): () => void;
  };
  tab: {
    complete(req: TabRequest): Promise<TabResponse | null>;
    getConfig(): Promise<TabConfig>;
    setConfig(config: TabConfig): Promise<void>;
  };
  inlineAI: {
    edit(req: InlineEditRequest): Promise<InlineEditResponse>;
  };
  composer: {
    onRequest(cb: (payload: ComposerRequestPayload) => void): () => void;
    respond(payload: ComposerResponsePayload): Promise<void>;
  };
  background: {
    list(): Promise<BackgroundTaskSummary[]>;
    dispatch(req: BackgroundDispatchRequest): Promise<BackgroundTaskSummary>;
    abort(id: string): Promise<void>;
    merge(id: string): Promise<void>;
    onUpdate(cb: (tasks: BackgroundTaskSummary[]) => void): () => void;
    onOutput(cb: (payload: { id: string; line: string }) => void): () => void;
  };
  subagents: {
    list(): Promise<SubagentSummary[]>;
    abort(id: string): Promise<void>;
    onUpdate(cb: (summaries: SubagentSummary[]) => void): () => void;
    onEvent(cb: (payload: { subagentId: string; event: AgentEvent }) => void): () => void;
  };
  debate: {
    run(config: DebateConfig): Promise<DebateResult>;
    onRound(cb: (round: DebateRound) => void): () => void;
  };
  consensus: {
    run(prompt: string, threadCount?: number, providerOverrides?: ProviderId[]): Promise<ConsensusResult>;
  };
  snapshots: {
    list(chatId: string): Promise<SnapshotSummary[]>;
    get(id: string): Promise<SnapshotSummary | null>;
    capture(chatId: string): Promise<SnapshotSummary>;
    restore(snapshotId: string): Promise<{ restored: number; deleted: number }>;
    compare(snapshotIdA: string, snapshotIdB: string): Promise<FileChangeSummary[]>;
  };
  graph: {
    get(): Promise<DependencyGraph | null>;
    build(): Promise<void>;
    onUpdated(cb: (graph: DependencyGraph | null) => void): () => void;
  };
  coverage: {
    getFileCoverage(filePath: string): Promise<FileCoverage | null>;
  };
  verify: {
    run(filePathContext?: string[]): Promise<VerifyResult[]>;
    cancel(): Promise<void>;
    getConfig(): Promise<VerifyConfig>;
    setConfig(config: VerifyConfig): Promise<void>;
    onStageUpdate(cb: (result: VerifyResult) => void): () => void;
    onPreCommitChecklist(cb: (p: PreCommitChecklistPayload) => void): () => void;
    respondPreCommit(response: PreCommitChecklistResponse): Promise<void>;
  };
  watcher: {
    onErrorDetected(cb: (event: WatcherErrorEvent) => void): () => void;
  };
  audit: {
    exportSession(sessionId?: string): Promise<string>;
    saveAs(sessionId?: string): Promise<{ saved: boolean; filePath?: string }>;
  };
  architecture: {
    getConfig(): Promise<ArchitectureConfig>;
    setConfig(config: ArchitectureConfig): Promise<void>;
    validate(paths?: string[]): Promise<ArchRuleViolation[]>;
    onChanged(cb: (config: ArchitectureConfig) => void): () => void;
  };
  pr: {
    available(): Promise<boolean>;
    list(opts?: { state?: 'open' | 'closed' | 'all'; limit?: number }): Promise<GhPR[]>;
    view(numberOrUrl: number | string): Promise<GhPR>;
    diff(number: number): Promise<string>;
    checks(number: number): Promise<{ name: string; status: string; conclusion: string }[]>;
    comment(prNumber: number, path: string, line: number, body: string): Promise<void>;
  };
  recipes: {
    list(): Promise<Recipe[]>;
    get(id: string): Promise<Recipe | null>;
    save(recipe: Omit<Recipe, 'createdAt' | 'updatedAt'>): Promise<Recipe>;
    delete(id: string): Promise<void>;
    onChanged(cb: (recipes: Recipe[]) => void): () => void;
  };
  voice: {
    transcribe(audioBase64: string, format: 'webm' | 'mp3' | 'wav'): Promise<string>;
  };
  updater: {
    check(): Promise<UpdateState>;
    download(): Promise<UpdateState>;
    installNow(): Promise<void>;
    getState(): Promise<UpdateState>;
    onStateChanged(cb: (state: UpdateState) => void): () => void;
  };
  protocol: {
    onDeepLink(cb: (link: DeepLink) => void): () => void;
  };
  license: {
    getStatus(): Promise<LicenseStatus>;
    activate(token: string): Promise<{ ok: true; payload: LicensePayload } | { ok: false; error: string }>;
    deactivate(): Promise<LicenseStatus>;
    onStatusChanged(cb: (status: LicenseStatus) => void): () => void;
  };
  crash: {
    record(report: Omit<CrashReport, 'id' | 'ts'>): Promise<CrashReport>;
    list(): Promise<CrashReport[]>;
    clear(): Promise<void>;
    send(payload: { report: CrashReport; endpoint: string }): Promise<{ ok: boolean; error?: string }>;
    onReported(cb: (r: CrashReport) => void): () => void;
  };
  permissions: {
    getMode(): Promise<PermissionMode>;
    setMode(mode: PermissionMode): Promise<void>;
    onModeChanged(cb: (mode: PermissionMode) => void): () => void;
  };
  permissionRules: {
    getAll(): Promise<PermissionRuleSet>;
    saveGlobal(rules: Array<Omit<PermissionRule, 'source'>>): Promise<void>;
    saveWorkspace(rules: Array<Omit<PermissionRule, 'source'>>): Promise<void>;
    onChanged(cb: (ruleSet: PermissionRuleSet) => void): () => void;
  };
  privacy: {
    get(): Promise<PrivacySettings>;
    save(patch: Partial<PrivacySettings>): Promise<void>;
    onChanged(cb: (settings: PrivacySettings) => void): () => void;
    testRedact(text: string): Promise<RedactionResult>;
  };
  llmAudit: {
    list(opts?: { limit?: number; sinceTs?: number }): Promise<AuditLLMRequest[]>;
    clear(): Promise<void>;
    exportJson(): Promise<string>;
    exportCsv(): Promise<string>;
    onRecorded(cb: (record: AuditLLMRequest) => void): () => void;
  };
  plugins: {
    list(): Promise<InstalledPlugin[]>;
    setEnabled(id: string, enabled: boolean): Promise<void>;
    uninstall(id: string): Promise<void>;
    install(opts: {
      folderPath?: string;
      zipPath?: string;
      zipData?: ArrayBuffer;
    }): Promise<{ ok: boolean; error?: string }>;
    getThemeFiles(): Promise<string[]>;
    getCommands(): Promise<PluginCommandContribution[]>;
    onChanged(cb: (plugins: InstalledPlugin[]) => void): () => void;
  };
  marketplace: {
    fetch(opts?: { force?: boolean }): Promise<MarketplaceRegistry>;
    refresh(): Promise<MarketplaceRegistry>;
    install(listing: MarketplaceListing): Promise<void>;
  };
  orgPolicy: {
    get(): Promise<ResolvedOrgPolicy>;
    reload(): Promise<ResolvedOrgPolicy>;
    onChanged(cb: (policy: ResolvedOrgPolicy) => void): () => void;
  };
  spend: {
    getStatus(): Promise<SpendStatus>;
    setLimits(patch: Partial<SpendLimits>): Promise<void>;
    onChanged(cb: (status: SpendStatus) => void): () => void;
    breakdown(spendWindow: SpendWindow): Promise<SpendBreakdown>;
    dailySeries(days: number): Promise<SpendDayPoint[]>;
  };
  securityAgents: {
    list(): Promise<SecurityAgentDefinition[]>;
    run(req: SecurityRunRequest): Promise<string>;
  };
  pulse: {
    getSnapshot(): Promise<PulseSnapshot>;
    onChanged(cb: (snapshot: PulseSnapshot) => void): () => void;
  };
  appSettings: {
    get(): Promise<AppSettings>;
    set(patch: Partial<AppSettings>): Promise<AppSettings>;
  };
  terminalAI: {
    suggest(prompt: string, ctx?: { cwd?: string; history?: string[] }): Promise<string | null>;
    explain(stderr: string, ctx?: { command?: string; cwd?: string }): Promise<string | null>;
  };
  extensions: {
    list(): Promise<InstalledExtension[]>;
    install(opts: { zipPath?: string; zipData?: ArrayBuffer }): Promise<ExtensionInstallResult>;
    installFromMarketplace(extensionId: string): Promise<ExtensionInstallResult>;
    uninstall(id: string): Promise<void>;
    setEnabled(id: string, enabled: boolean): Promise<void>;
    searchMarketplace(query: string): Promise<OpenVsxResult[]>;
    getThemes(): Promise<PreparedTheme[]>;
    onChanged(cb: (extensions: InstalledExtension[]) => void): () => void;
  };
  debug: {
    start(config: LaunchConfig): Promise<void>;
    stop(): Promise<void>;
    continue(): Promise<void>;
    stepOver(): Promise<void>;
    stepIn(): Promise<void>;
    stepOut(): Promise<void>;
    pause(): Promise<void>;
    setBreakpoints(filePath: string, breakpoints: Breakpoint[]): Promise<Breakpoint[]>;
    getThreads(): Promise<DebugThread[]>;
    getStackTrace(threadId: number): Promise<DebugFrame[]>;
    getScopes(frameId: number): Promise<DebugScope[]>;
    getVariables(reference: number): Promise<DebugVariable[]>;
    evaluate(expression: string, frameId?: number): Promise<DebugVariable>;
    listConfigs(workspaceRoot: string): Promise<LaunchConfig[]>;
    saveConfig(workspaceRoot: string, config: LaunchConfig): Promise<void>;
    onStateChanged(cb: (state: DebugSessionState) => void): () => void;
    onStopped(cb: (payload: { threadId: number; reason: string; filePath?: string; line?: number }) => void): () => void;
    onOutput(cb: (event: DebugOutputEvent) => void): () => void;
    onBreakpointChanged(cb: (event: DebugBreakpointEvent) => void): () => void;
    onAdapterMissing(cb: (hint: DebugAdapterHint) => void): () => void;
  };
  projects: {
    list(): Promise<Project[]>;
    create(name: string, workspaceRoot: string | null): Promise<Project>;
    rename(id: string, name: string): Promise<void>;
    delete(id: string): Promise<void>;
    onChanged(cb: (projects: Project[]) => void): () => void;
  };
  claudemd: {
    getLoaded(): Promise<ClaudeMdLoaded>;
    onChanged(cb: (loaded: ClaudeMdLoaded) => void): () => void;
  };
}
