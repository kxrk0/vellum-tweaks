import { contextBridge, ipcRenderer, webFrame } from 'electron';
import { IPC } from '@shared/ipc-channels';
import { withBootRetry } from './invoke-retry';
import type {
  AccountPhase,
  AccountSnapshot,
  AgentEvent,
  CheckpointRewindResult,
  SideAnswer,
  AutomationDraft,
  AutomationSaveResult,
  AutomationView,
  SentinelConfig,
  SentinelDismissReason,
  SentinelSaveResult,
  SentinelSource,
  SentinelView,
  SentinelGoalIdea,
  SentinelProposal,
  SentinelProposalEdit,
  RunnerSentinelCall,
  ImportCandidate,
  CrashReport,
  DeepLink,
  ModeId,
  ProviderId,
  PermissionMode,
  PulseSnapshot,
  AppSettings,
  ModelMetadataMsg,
  EditorOpenedFile,
  DiffRequestPayload,
  DiffExternalChangePayload,
  DiffResponsePayload,
  ToolApprovalRequest,
  ToolApprovalDecision,
  TerminalCreateOpts,
  TerminalProfile,
  TerminalSessionMeta,
  TerminalOutputChunk,
  TerminalExitEvent,
  FileTreeEntry,
  ContextBreakdown,
  CompactRequest,
  CompactResult,
  CompactProgress,
  MemoryEntry,
  MemoryIndex,
  MemoryType,
  RuleEntry,
  ClaudeMdLoaded,
  HookConfig,
  HookExecutionResult,
  HookEvent,
  DiagnosticsRequestPayload,
  RailBrowserRequestPayload,
  RailBrowserResponsePayload,
  DiagnosticsResponsePayload,
  SearchOpts,
  SearchMatch,
  GitStatusSummary,
  BlameLineResult,
  LspLocation,
  LspHover,
  LspRenameLocation,
  LspWorkspaceSymbol,
  LspNavTreeNode,
  RichContentBlock,
  ChatSession,
  ChatSearchHit,
  ApiServerStatus,
  HistoryTurn,
  SnippetEntry,
  IndexProgress,
  IndexStatus,
  EmbedderConfig,
  MCPServerConfig,
  MCPServerStatus,
  SubagentSummary,
  ProjectDNA,
  BrainSectionView,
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
  SnapshotSummary,
  RestoreOutcome,
  FileChangeSummary,
  FileAuthorship,
  DependencyGraph,
  VerifyConfig,
  VerifyResult,
  Project,
  WatcherErrorEvent,
  ArchitectureConfig,
  ArchitectureLoaded,
  ArchRuleViolation,
  GhPR,
  GhCheckRun,
  Recipe,
  WorkspaceSettings,
  UpdateState,
  PortableGitStatus,
  LicensePayload,
  LicenseStatus,
  PermissionRule,
  PermissionRuleSet,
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
  LspMissingServerHint,
  InstalledExtension,
  ExtensionInstallResult,
  ExtensionImportSummary,
  OpenVsxResult,
  PreparedTheme, ExternalOpenResult
} from '@shared/types';

/**
 * One wrapper for all 281 invokes in this file.
 *
 * `main/index.ts` opens the window and then registers for another six hundred
 * lines: 47 of the 57 `register*Handlers` groups run AFTER `createWindow()`.
 * The renderer mounts and starts asking while that is still happening, so a
 * call can land before its handler exists and fail permanently —
 * `No handler registered for 'projects:list'`, once in this machine's crash
 * log, as an unhandled rejection.
 *
 * Patched on the object rather than threaded through every call site: 281
 * edits to add a wait is churn, and a wrapper someone forgets to use at the
 * 282nd is the same bug again.
 */
try {
  const _rawInvoke = ipcRenderer.invoke.bind(ipcRenderer);
  const _retryingInvoke = withBootRetry(
    _rawInvoke as (c: string, ...a: unknown[]) => Promise<unknown>
  );
  (ipcRenderer as unknown as { invoke: typeof _retryingInvoke }).invoke = _retryingInvoke;
} catch {
  // A future Electron could make this non-writable, and a preload that throws
  // takes the whole window with it. The retry is an improvement on a rare
  // boot race; it is not worth the app.
}


/**
 * Preload bridge — exposes a typed `window.api` object to the renderer
 * via contextBridge. No Node APIs leak through; every call routes through
 * a named IPC channel defined in @shared/ipc-channels.
 */

export const api = {
  settingsImport: {
    detect: (): Promise<ImportCandidate[]> =>
      ipcRenderer.invoke(IPC.SettingsImport.Detect),
    apply: (ids: string[]): Promise<{ applied: number }> =>
      ipcRenderer.invoke(IPC.SettingsImport.Apply, ids),
  },
  workspace: {
    openFolder: (): Promise<string | null> =>
      ipcRenderer.invoke(IPC.Workspace.OpenFolder),
    /** Open a folder directly by absolute path — used for welcome-screen
     *  recents and auto-restore of the last workspace. */
    openAtPath: (absPath: string): Promise<string | null> =>
      ipcRenderer.invoke(IPC.Workspace.OpenAtPath, absPath),
    closeRoot: (): Promise<void> =>
      ipcRenderer.invoke(IPC.Workspace.CloseRoot),
    attachRoot: (): Promise<{ name: string; path: string } | null> =>
      ipcRenderer.invoke(IPC.Workspace.AttachRoot),
    detachRoot: (name: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Workspace.DetachRoot, name),
    listAttachedRoots: (): Promise<Array<{ name: string; path: string }>> =>
      ipcRenderer.invoke(IPC.Workspace.ListAttachedRoots),
    getCurrent: (): Promise<string | null> =>
      ipcRenderer.invoke(IPC.Workspace.GetCurrent),
    recentFolders: (): Promise<string[]> =>
      ipcRenderer.invoke(IPC.Workspace.RecentFolders),
    dependencies: (): Promise<string[]> => ipcRenderer.invoke(IPC.Workspace.Dependencies),
    /** Root changed in main (e.g. the agent adopted the default folder). */
    onRootChanged: (cb: (root: string | null, isScratch?: boolean) => void): (() => void) => {
      const handler = (_e: unknown, root: string | null, isScratch?: boolean): void =>
        cb(root, isScratch);
      ipcRenderer.on(IPC.Workspace.RootChanged, handler);
      return () => ipcRenderer.removeListener(IPC.Workspace.RootChanged, handler);
    },
    getAllFiles: (): Promise<{ path: string; name: string }[]> =>
      ipcRenderer.invoke(IPC.Workspace.GetAllFiles),
    search: (opts: SearchOpts): Promise<SearchMatch[]> =>
      ipcRenderer.invoke(IPC.Workspace.Search, opts),
    getSettings: (workspacePath: string): Promise<WorkspaceSettings> =>
      ipcRenderer.invoke(IPC.Workspace.GetSettings, workspacePath),
    saveSettings: (workspacePath: string, patch: Partial<WorkspaceSettings>): Promise<WorkspaceSettings> =>
      ipcRenderer.invoke(IPC.Workspace.SaveSettings, workspacePath, patch),

    /** UI-driven FS operations — context menu, drag-drop, keyboard shortcuts. */
    fs: {
      createFile: (relPath: string): Promise<void> =>
        ipcRenderer.invoke(IPC.WorkspaceFs.CreateFile, relPath),
      createDirectory: (relPath: string): Promise<void> =>
        ipcRenderer.invoke(IPC.WorkspaceFs.CreateDirectory, relPath),
      rename: (srcRel: string, dstRel: string): Promise<void> =>
        ipcRenderer.invoke(IPC.WorkspaceFs.Rename, srcRel, dstRel),
      delete: (relPath: string): Promise<void> =>
        ipcRenderer.invoke(IPC.WorkspaceFs.Delete, relPath),
      copy: (srcRel: string, dstRel: string): Promise<void> =>
        ipcRenderer.invoke(IPC.WorkspaceFs.Copy, srcRel, dstRel),
      revealInOS: (relPath: string): Promise<void> =>
        ipcRenderer.invoke(IPC.WorkspaceFs.RevealInOS, relPath)
    }
  },

  chat: {
    sendMessage: (text: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Chat.SendMessage, text),
    sendRichMessage: (blocks: RichContentBlock[]): Promise<void> =>
      ipcRenderer.invoke(IPC.Chat.SendRichMessage, blocks),
    queueUserMessage: (
      input: string | RichContentBlock[]
    ): Promise<{ queued: boolean; refused?: boolean }> =>
      ipcRenderer.invoke(IPC.Chat.QueueUserMessage, input),
    cancelQueuedMessages: (): Promise<{ cancelled: number }> =>
      ipcRenderer.invoke(IPC.Chat.CancelQueuedMessages),
    abort: (): Promise<void> => ipcRenderer.invoke(IPC.Chat.Abort),
    sideQuestion: (question: string): Promise<SideAnswer> =>
      ipcRenderer.invoke(IPC.Chat.SideQuestion, question),
    /** `/plan-tasks`: the chat's model drafts a tree of fleet tasks for review. */
    draftTaskPlan: (request: string): Promise<TaskPlanDraftResult> =>
      ipcRenderer.invoke(IPC.Chat.DraftTaskPlan, request),
    reset: (): Promise<void> => ipcRenderer.invoke(IPC.Chat.Reset),
    changeMode: (mode: ModeId): Promise<void> =>
      ipcRenderer.invoke(IPC.Chat.ChangeMode, mode),
    changeModel: (provider: ProviderId, model: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Chat.ChangeModel, provider, model),
    /** Subscribe to AgentEvent broadcasts from main. Returns unsubscribe fn. */
    onAgentEvent: (cb: (event: AgentEvent, chatId?: string | null) => void): (() => void) => {
      const handler = (
        _e: Electron.IpcRendererEvent,
        event: AgentEvent,
        chatId?: string | null
      ): void => cb(event, chatId);
      ipcRenderer.on(IPC.Chat.AgentEvent, handler);
      return () => ipcRenderer.off(IPC.Chat.AgentEvent, handler);
    },
    /** Truncate history at messageIndex, resubmit with newText. */
    editAndResubmit: (messageIndex: number, newText: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Chat.EditAndResubmit, messageIndex, newText),
    /** Fork current chat through messageIndex; returns new chatId or null. */
    fork: (throughMessageIndex: number): Promise<string | null> =>
      ipcRenderer.invoke(IPC.Chat.Fork, throughMessageIndex),
    /** Checkpoint rewind: restore files to a turn AND cut the transcript there. */
    rewindTo: (userTurnIndex: number): Promise<CheckpointRewindResult> =>
      ipcRenderer.invoke(IPC.Chat.RewindTo, userTurnIndex),
    /** Walk all persisted sessions for AI tool calls that touched filePath. */
    getAIAuthorshipForFile: (filePath: string): Promise<FileAuthorship> =>
      ipcRenderer.invoke(IPC.Chat.GetAIAuthorshipForFile, filePath)
  },
  fs: {
    saveFileDialog: (defaultName: string, content: string): Promise<{ saved: boolean; filePath?: string }> =>
      ipcRenderer.invoke(IPC.Fs.SaveFileDialog, defaultName, content)
  },

  clipboard: {
    writeText: (text: string): Promise<void> => ipcRenderer.invoke(IPC.Clipboard.WriteText, text),
    readText: (): Promise<string> => ipcRenderer.invoke(IPC.Clipboard.ReadText),
  },

  secrets: {
    setKey: (provider: ProviderId, key: string): Promise<boolean> =>
      ipcRenderer.invoke(IPC.Secrets.SetKey, provider, key),
    deleteKey: (provider: ProviderId): Promise<boolean> =>
      ipcRenderer.invoke(IPC.Secrets.DeleteKey, provider),
    listConfigured: (): Promise<ProviderId[]> =>
      ipcRenderer.invoke(IPC.Secrets.ListConfigured),
    /** Workspace-scoped key variants — stored under workspace:<wid>:<provider>. */
    setWorkspaceKey: (provider: ProviderId, key: string, workspacePath: string): Promise<boolean> =>
      ipcRenderer.invoke(IPC.Secrets.SetWorkspaceKey, provider, key, workspacePath),
    deleteWorkspaceKey: (provider: ProviderId, workspacePath: string): Promise<boolean> =>
      ipcRenderer.invoke(IPC.Secrets.DeleteWorkspaceKey, provider, workspacePath),
    listWorkspaceKeys: (workspacePath: string): Promise<ProviderId[]> =>
      ipcRenderer.invoke(IPC.Secrets.ListWorkspaceKeys, workspacePath)
  },

  models: {
    list: (provider: ProviderId): Promise<ModelMetadataMsg[]> =>
      ipcRenderer.invoke(IPC.Models.List, provider),
    validateKey: (provider: ProviderId, key: string): Promise<{ valid: boolean; error?: string }> =>
      ipcRenderer.invoke(IPC.Models.ValidateKey, provider, key)
  },

  /**
   * Editor surface — used by the renderer's Monaco-backed editor pane.
   * Distinct from agent tool calls; this is the user editing manually.
   */
  editor: {
    openFile: (relPath: string): Promise<EditorOpenedFile> =>
      ipcRenderer.invoke(IPC.Editor.OpenFile, relPath),
    saveFile: (relPath: string, content: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Editor.SaveFile, relPath, content),
  },

  /**
   * Diff approval — main broadcasts a pending request, the overlay UI
   * handles it, then we ship the user's decision back to main.
   */
  diff: {
    /** Subscribe to incoming diff requests. Returns unsubscribe fn. */
    onRequest: (cb: (req: DiffRequestPayload) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, req: DiffRequestPayload): void =>
        cb(req);
      ipcRenderer.on(IPC.Diff.Request, handler);
      return () => ipcRenderer.off(IPC.Diff.Request, handler);
    },
    /** Send the user's decision back to main; resolves the tool's
     *  pending promise so it can either write or abort. */
    respond: (response: DiffResponsePayload): Promise<void> =>
      ipcRenderer.invoke(IPC.Diff.Response, response),
    /** Subscribe to external-change notifications. Returns unsubscribe fn.
     *  Main fires this when the file under review changes on disk. */
    onExternalChange: (cb: (payload: DiffExternalChangePayload) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, payload: { id: string; path: string }): void =>
        cb(payload);
      ipcRenderer.on(IPC.Diff.ExternalChange, handler);
      return () => ipcRenderer.off(IPC.Diff.ExternalChange, handler);
    },
    /** Re-read the current file from disk and re-broadcast the diff request
     *  with fresh `current` content. Does NOT resolve the pending tool promise. */
    refreshCurrent: (id: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Diff.RefreshCurrent, id),
  },

  /**
   * Tool approval — non-edit tools in 'ask' / 'accept-edits' modes surface
   * an approval overlay before executing. Main broadcasts Request; renderer
   * invokes Response to resolve the pending tool Promise.
   */
  toolApproval: {
    /** Subscribe to incoming tool-approval requests. Returns unsubscribe fn. */
    onRequest: (cb: (req: ToolApprovalRequest) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, req: ToolApprovalRequest): void =>
        cb(req);
      ipcRenderer.on(IPC.ToolApproval.Request, handler);
      return () => ipcRenderer.off(IPC.ToolApproval.Request, handler);
    },
    /** Send the user's decision back to main to resolve the pending tool call. */
    respond: (decision: ToolApprovalDecision): Promise<void> =>
      ipcRenderer.invoke(IPC.ToolApproval.Response, decision)
  },

  /**
   * Terminal pane — multi-session PTY managed in main. The renderer's
   * xterm.js pipes user keystrokes through `write` and re-renders main's
   * `onOutput` broadcasts.
   */
  terminal: {
    create: (opts?: TerminalCreateOpts): Promise<TerminalSessionMeta> =>
      ipcRenderer.invoke(IPC.Terminal.Create, opts ?? {}),
    attach: (id: string, cols?: number, rows?: number): Promise<TerminalSessionMeta | null> =>
      ipcRenderer.invoke(IPC.Terminal.Attach, id, cols, rows),
    list: (): Promise<TerminalSessionMeta[]> =>
      ipcRenderer.invoke(IPC.Terminal.List),
    write: (id: string, data: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Terminal.Write, id, data),
    resize: (id: string, cols: number, rows: number): Promise<void> =>
      ipcRenderer.invoke(IPC.Terminal.Resize, id, cols, rows),
    dispose: (id: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Terminal.Dispose, id),
    /** Run a one-shot command (used by the agent's execute_command tool
     *  via main; renderer can also call this for "Run in terminal"
     *  shortcuts later). Returns when the session exits. */
    run: (
      command: string,
      cwd?: string
    ): Promise<{ id: string; code: number | null; output: string }> =>
      ipcRenderer.invoke(IPC.Terminal.Run, command, cwd),
    onOutput: (cb: (chunk: TerminalOutputChunk) => void): (() => void) => {
      const handler = (
        _e: Electron.IpcRendererEvent,
        chunk: TerminalOutputChunk
      ): void => cb(chunk);
      ipcRenderer.on(IPC.Terminal.Output, handler);
      return () => ipcRenderer.off(IPC.Terminal.Output, handler);
    },
    onExit: (cb: (event: TerminalExitEvent) => void): (() => void) => {
      const handler = (
        _e: Electron.IpcRendererEvent,
        event: TerminalExitEvent
      ): void => cb(event);
      ipcRenderer.on(IPC.Terminal.Exit, handler);
      return () => ipcRenderer.off(IPC.Terminal.Exit, handler);
    },
    listProfiles: (): Promise<TerminalProfile[]> =>
      ipcRenderer.invoke(IPC.Terminal.ListProfiles),
    saveProfile: (profile: TerminalProfile): Promise<void> =>
      ipcRenderer.invoke(IPC.Terminal.SaveProfile, profile),
    deleteProfile: (id: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Terminal.DeleteProfile, id)
  },

  /**
   * Portable Git auto-installer (Windows). Downloads MinGit so the agent's
   * terminal gets a real bash shell (&&-chains, POSIX operators).
   */
  portableGit: {
    status: (): Promise<PortableGitStatus> =>
      ipcRenderer.invoke(IPC.PortableGit.Status),
    install: (): Promise<PortableGitStatus> =>
      ipcRenderer.invoke(IPC.PortableGit.Install),
    onChanged: (cb: (status: PortableGitStatus) => void): (() => void) => {
      const handler = (_e: unknown, status: PortableGitStatus): void => cb(status);
      ipcRenderer.on(IPC.PortableGit.Changed, handler);
      return () => ipcRenderer.off(IPC.PortableGit.Changed, handler);
    }
  },

  window: {
    minimize: (): Promise<void> => ipcRenderer.invoke(IPC.Window.Minimize),
    maximizeToggle: (): Promise<boolean> => ipcRenderer.invoke(IPC.Window.MaximizeToggle),
    close: (): Promise<void> => ipcRenderer.invoke(IPC.Window.Close),
    isMaximized: (): Promise<boolean> => ipcRenderer.invoke(IPC.Window.IsMaximized),
    /** invoke(active): shrink the frame to the first-run wizard, or restore it. */
    firstRun: (active: boolean): Promise<void> =>
      ipcRenderer.invoke(IPC.Window.FirstRun, active)
  },

  /**
   * Context engineering surface — token accounting, the Inspector
   * overlay's data feed, and the manual `/compact` trigger.
   */
  context: {
    getBreakdown: (): Promise<ContextBreakdown> =>
      ipcRenderer.invoke(IPC.Context.GetBreakdown),
    compactNow: (req: CompactRequest): Promise<CompactResult> =>
      ipcRenderer.invoke(IPC.Context.CompactRequest, req),
    setSectionMuted: (sectionId: string, muted: boolean): Promise<void> =>
      ipcRenderer.invoke(IPC.Context.SetSectionMuted, sectionId, muted),
    onUsageUpdate: (cb: (b: ContextBreakdown) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, b: ContextBreakdown): void => cb(b);
      ipcRenderer.on(IPC.Context.UsageUpdate, handler);
      return () => ipcRenderer.off(IPC.Context.UsageUpdate, handler);
    },
    onCompactProgress: (cb: (p: CompactProgress) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, p: CompactProgress): void => cb(p);
      ipcRenderer.on(IPC.Context.CompactProgress, handler);
      return () => ipcRenderer.off(IPC.Context.CompactProgress, handler);
    },
    onCompactDone: (cb: (r: CompactResult) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, r: CompactResult): void => cb(r);
      ipcRenderer.on(IPC.Context.CompactDone, handler);
      return () => ipcRenderer.off(IPC.Context.CompactDone, handler);
    }
  },

  /** Memory store — what Vellum has learned about your projects. */
  memory: {
    list: (): Promise<MemoryIndex> => ipcRenderer.invoke(IPC.Memory.List),
    get: (id: string): Promise<MemoryEntry | null> =>
      ipcRenderer.invoke(IPC.Memory.Get, id),
    save: (entry: Omit<MemoryEntry, 'createdAt' | 'updatedAt'>): Promise<MemoryEntry> =>
      ipcRenderer.invoke(IPC.Memory.Save, entry),
    delete: (id: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Memory.Delete, id),
    onChanged: (cb: (idx: MemoryIndex) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, idx: MemoryIndex): void =>
        cb(idx);
      ipcRenderer.on(IPC.Memory.Changed, handler);
      return () => ipcRenderer.off(IPC.Memory.Changed, handler);
    },
    /** Subscribe to correction-derived memory suggestions. Returns unsubscribe fn. */
    onSuggestion: (cb: (payload: { text: string }) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, payload: { text: string }): void =>
        cb(payload);
      ipcRenderer.on(IPC.Memory.Suggestion, handler);
      return () => ipcRenderer.off(IPC.Memory.Suggestion, handler);
    }
  },

  /** Path-scoped rules. */
  rules: {
    list: (): Promise<RuleEntry[]> => ipcRenderer.invoke(IPC.Rules.List),
    get: (id: string): Promise<RuleEntry | null> =>
      ipcRenderer.invoke(IPC.Rules.Get, id),
    save: (rule: Omit<RuleEntry, 'updatedAt' | 'active'>): Promise<RuleEntry> =>
      ipcRenderer.invoke(IPC.Rules.Save, rule),
    delete: (id: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Rules.Delete, id),
    onChanged: (cb: (rules: RuleEntry[]) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, rules: RuleEntry[]): void =>
        cb(rules);
      ipcRenderer.on(IPC.Rules.Changed, handler);
      return () => ipcRenderer.off(IPC.Rules.Changed, handler);
    }
  },

  /** Hooks — event-driven automation registry. */
  hooks: {
    list: (): Promise<HookConfig[]> => ipcRenderer.invoke(IPC.Hooks.List),
    get: (id: string): Promise<HookConfig | null> =>
      ipcRenderer.invoke(IPC.Hooks.Get, id),
    save: (hook: Omit<HookConfig, 'id'> & { id?: string }): Promise<HookConfig> =>
      ipcRenderer.invoke(IPC.Hooks.Save, hook),
    delete: (id: string): Promise<void> => ipcRenderer.invoke(IPC.Hooks.Delete, id),
    dryRun: (
      id: string,
      samplePayload: Record<string, unknown>
    ): Promise<HookExecutionResult> =>
      ipcRenderer.invoke(IPC.Hooks.DryRun, id, samplePayload),
    onChanged: (cb: (hooks: HookConfig[]) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, hooks: HookConfig[]): void =>
        cb(hooks);
      ipcRenderer.on(IPC.Hooks.Changed, handler);
      return () => ipcRenderer.off(IPC.Hooks.Changed, handler);
    },
    onFired: (
      cb: (event: { event: HookEvent; result: HookExecutionResult; hookName: string }) => void
    ): (() => void) => {
      const handler = (
        _e: Electron.IpcRendererEvent,
        payload: { event: HookEvent; result: HookExecutionResult; hookName: string }
      ): void => cb(payload);
      ipcRenderer.on(IPC.Hooks.Fired, handler);
      return () => ipcRenderer.off(IPC.Hooks.Fired, handler);
    }
  },

  /**
   * Diagnostics bridge — renderer subscribes to Request broadcasts and
   * invokes Response to send Monaco markers back to main.
   */
  screenshot: {
    /** Full-resolution capture as a data URL, or null when it is gone. */
    read: (absPath: string): Promise<string | null> =>
      ipcRenderer.invoke(IPC.Screenshot.Read, absPath),
  },

  railBrowser: {
    /** Subscribe to agent browser commands. Returns unsubscribe fn. */
    onRequest: (cb: (req: RailBrowserRequestPayload) => void): (() => void) => {
      const handler = (
        _e: Electron.IpcRendererEvent,
        req: RailBrowserRequestPayload
      ): void => cb(req);
      ipcRenderer.on(IPC.RailBrowser.Request, handler);
      return () => ipcRenderer.off(IPC.RailBrowser.Request, handler);
    },
    /** Answer one command. */
    respond: (payload: RailBrowserResponsePayload): Promise<void> =>
      ipcRenderer.invoke(IPC.RailBrowser.Response, payload),
  },

  diagnostics: {
    /** Subscribe to incoming diagnostics requests. Returns unsubscribe fn. */
    onRequest: (cb: (req: DiagnosticsRequestPayload) => void): (() => void) => {
      const handler = (
        _e: Electron.IpcRendererEvent,
        req: DiagnosticsRequestPayload
      ): void => cb(req);
      ipcRenderer.on(IPC.Diagnostics.Request, handler);
      return () => ipcRenderer.off(IPC.Diagnostics.Request, handler);
    },
    /** Respond to a diagnostics request with the collected markers. */
    respond: (payload: DiagnosticsResponsePayload): Promise<void> =>
      ipcRenderer.invoke(IPC.Diagnostics.Response, payload),
    /** Subscribe to LSP pre-flight findings (new errors an edit introduced). */
    onPreflight: (
      cb: (finding: { path: string; count: number; preview: string[] }) => void
    ): (() => void) => {
      const handler = (
        _e: Electron.IpcRendererEvent,
        finding: { path: string; count: number; preview: string[] }
      ): void => cb(finding);
      ipcRenderer.on(IPC.Diagnostics.Preflight, handler);
      return () => ipcRenderer.off(IPC.Diagnostics.Preflight, handler);
    }
  },

  /** CLAUDE.md cascade — Inspector debug surface. */
  claudemd: {
    getLoaded: (): Promise<ClaudeMdLoaded> =>
      ipcRenderer.invoke(IPC.ClaudeMd.GetLoaded),
    onChanged: (cb: (loaded: ClaudeMdLoaded) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, loaded: ClaudeMdLoaded): void =>
        cb(loaded);
      ipcRenderer.on(IPC.ClaudeMd.Changed, handler);
      return () => ipcRenderer.off(IPC.ClaudeMd.Changed, handler);
    }
  },

  /**
   * Git status — file tree decoration polling.
   * getStatus returns the latest cached GitStatusSummary (or null if not in a repo).
   * onStatusUpdate fires every ~5 s when the workspace changes.
   */
  git: {
    getStatus: (): Promise<GitStatusSummary | null> =>
      ipcRenderer.invoke(IPC.Git.Status),
    onStatusUpdate: (cb: (summary: GitStatusSummary | null) => void): (() => void) => {
      const handler = (
        _e: Electron.IpcRendererEvent,
        summary: GitStatusSummary | null
      ): void => cb(summary);
      ipcRenderer.on(IPC.Git.StatusUpdate, handler);
      return () => ipcRenderer.off(IPC.Git.StatusUpdate, handler);
    },
    /** Single-line inline blame. Returns null when path is not in a git repo. */
    blameLine: (filePath: string, line: number): Promise<BlameLineResult | null> =>
      ipcRenderer.invoke(IPC.Git.BlameLine, filePath, line),
    /** Generate a Conventional Commit message from the staged diff. Throws
     *  if there are no staged changes or no API key is configured. */
    generateCommitMessage: (): Promise<string> =>
      ipcRenderer.invoke(IPC.Git.GenerateCommitMessage),
    /** Create a local branch in the current workspace. When `checkout` is
     *  omitted or true the new branch is also checked out. */
    initRepo: (): Promise<void> => ipcRenderer.invoke(IPC.Git.InitRepo),
    createBranch: (payload: { name: string; checkout?: boolean }): Promise<void> =>
      ipcRenderer.invoke(IPC.Git.CreateBranch, payload),
    /** Check out an existing branch in the current workspace. */
    checkout: (name: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Git.Checkout, name),
    /** Local branches + the current one. */
    branches: (): Promise<{ current: string; branches: string[] }> =>
      ipcRenderer.invoke(IPC.Git.Branches),
    /** Discard a file's uncommitted changes. DESTRUCTIVE — confirm first. */
    discardFile: (relPath: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Git.DiscardFile, relPath),
    /** Discard EVERY uncommitted change. DESTRUCTIVE — double-confirm. */
    discardAll: (): Promise<void> =>
      ipcRenderer.invoke(IPC.Git.DiscardAll),
    /** Stage one hunk (text starts at its @@ header). */
    stageHunk: (payload: { path: string; hunk: string }): Promise<void> =>
      ipcRenderer.invoke(IPC.Git.StageHunk, payload),
    /** Unstage one hunk. */
    unstageHunk: (payload: { path: string; hunk: string }): Promise<void> =>
      ipcRenderer.invoke(IPC.Git.UnstageHunk, payload),
    /** DESTRUCTIVE: undo one hunk on disk (reverse working-tree apply). */
    discardHunk: (payload: { path: string; hunk: string }): Promise<void> =>
      ipcRenderer.invoke(IPC.Git.DiscardHunk, payload),
    /** `git diff --cached` — the staged side. */
    getStagedDiff: (): Promise<string> =>
      ipcRenderer.invoke(IPC.Git.GetStagedDiff),
    /** Bare `git diff` — unstaged side only. */
    getUnstagedDiff: (): Promise<string> =>
      ipcRenderer.invoke(IPC.Git.GetUnstagedDiff),
    /** Stage a whole file (`git add -- <path>`). */
    stageFile: (relPath: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Git.StageFile, relPath),
    /** Stage everything (`git add -A`). */
    stageAll: (): Promise<void> =>
      ipcRenderer.invoke(IPC.Git.StageAll),
    /** Unstage everything (`git reset`, working tree untouched). */
    unstageAll: (): Promise<void> =>
      ipcRenderer.invoke(IPC.Git.UnstageAll),
    /** Return the full `git diff HEAD` for the current workspace.
     *  Resolves with an empty string when the tree is clean. */
    getDiff: (): Promise<string> =>
      ipcRenderer.invoke(IPC.Git.GetDiff),
    /** Working-tree diff clustered by intent via the fast model. Null = no
     *  grouping available — callers fall back to the raw diff. */
    groupDiffByIntent: (): Promise<import('@shared/types').IntentGroupResult | null> =>
      ipcRenderer.invoke(IPC.Git.GroupDiffByIntent),
    /** Return a file's content at HEAD (`git show HEAD:<rel>`). Resolves with an
     *  empty string when the file is untracked / new. Seeds the diff editor. */
    getFileAtHead: (filePath: string): Promise<string> =>
      ipcRenderer.invoke(IPC.Git.GetFileAtHead, filePath),
    /** Stage (when addAll, default true) and commit locally. Never pushes.
     *  Throws when no workspace is open or nothing is staged. */
    commit: (payload: { message: string; addAll?: boolean }): Promise<{ hash: string; branch: string }> =>
      ipcRenderer.invoke(IPC.Git.Commit, payload),
    /** Push the current branch. Refuses main/master without force. */
    push: (payload?: { remote?: string; force?: boolean }): Promise<{ branch: string; output: string }> =>
      ipcRenderer.invoke(IPC.Git.Push, payload ?? {}),
    /** Pull the current branch. Refuses on a dirty working tree. */
    pull: (payload?: { remote?: string; rebase?: boolean }): Promise<{ output: string }> =>
      ipcRenderer.invoke(IPC.Git.Pull, payload ?? {}),
    /** Fetch + prune; returns the ahead/behind gap it just learned. */
    fetch: (payload?: { remote?: string }): Promise<{ ahead: number; behind: number }> =>
      ipcRenderer.invoke(IPC.Git.Fetch, payload ?? {}),
    /** Add a remote (https:// or git@ only). */
    addRemote: (payload: { name: string; url: string }): Promise<void> =>
      ipcRenderer.invoke(IPC.Git.AddRemote, payload),
    /** Commits this branch has and its upstream does not, newest first. */
    outgoing: (limit?: number): Promise<import('@shared/types').OutgoingCommits> =>
      ipcRenderer.invoke(IPC.Git.Outgoing, limit)
  },

  /**
   * Git + GitHub connection — the wiring around the working tree: is there a
   * git binary, an identity, a remote, and a GitHub credential.
   */
  gitConnection: {
    status: (force?: boolean): Promise<import('@shared/types').GitConnection> =>
      ipcRenderer.invoke(IPC.GitConnection.Status, force === true),
    setIdentity: (payload: { name: string; email: string }): Promise<void> =>
      ipcRenderer.invoke(IPC.GitConnection.SetIdentity, payload),
    onChanged: (cb: (c: import('@shared/types').GitConnection) => void): (() => void) => {
      const handler = (
        _e: Electron.IpcRendererEvent,
        c: import('@shared/types').GitConnection
      ): void => cb(c);
      ipcRenderer.on(IPC.GitConnection.Changed, handler);
      return () => ipcRenderer.off(IPC.GitConnection.Changed, handler);
    }
  },

  /** GitHub account + repositories. */
  github: {
    /** Starts `gh auth login --web` in a terminal session the dock adopts. */
    login: (): Promise<{ sessionId: string }> => ipcRenderer.invoke(IPC.GitHub.Login),
    logout: (): Promise<void> => ipcRenderer.invoke(IPC.GitHub.Logout),
    setToken: (token: string): Promise<void> => ipcRenderer.invoke(IPC.GitHub.SetToken, token),
    hasToken: (): Promise<boolean> => ipcRenderer.invoke(IPC.GitHub.HasToken),
    listRepos: (limit?: number): Promise<import('@shared/types').GhRepoSummary[]> =>
      ipcRenderer.invoke(IPC.GitHub.ListRepos, limit),
    clone: (payload: { nameWithOwner: string; parentDir?: string }): Promise<string> =>
      ipcRenderer.invoke(IPC.GitHub.Clone, payload),
    publish: (payload: { name: string; private: boolean }): Promise<string> =>
      ipcRenderer.invoke(IPC.GitHub.Publish, payload),
    defaultCloneDir: (): Promise<string> => ipcRenderer.invoke(IPC.GitHub.DefaultCloneDir)
  },

  /** Recommended MCP servers bundled with the app. */
  mcpCatalog: {
    list: (): Promise<import('@shared/types').McpCatalogEntry[]> =>
      ipcRenderer.invoke(IPC.McpCatalog.List),
    install: (id: string): Promise<void> => ipcRenderer.invoke(IPC.McpCatalog.Install, { id })
  },

  /**
   * Local HTTP API server — Phase B "vellum serve". Read-only JSON
   * endpoints on 127.0.0.1; started on demand via /serve slash.
   */
  apiServer: {
    status: (): Promise<ApiServerStatus> =>
      ipcRenderer.invoke(IPC.ApiServer.Status),
    start: (port?: number): Promise<ApiServerStatus> =>
      ipcRenderer.invoke(IPC.ApiServer.Start, port),
    stop: (): Promise<ApiServerStatus> =>
      ipcRenderer.invoke(IPC.ApiServer.Stop),
  },

  /**
   * LSP bridge — tsserver-backed language intelligence routed through main.
   * All methods return empty arrays / null on error so the renderer degrades
   * gracefully when tsserver is unavailable.
   */
  lsp: {
    workspaceSymbol: (query: string): Promise<LspWorkspaceSymbol[]> =>
      ipcRenderer.invoke(IPC.Lsp.WorkspaceSymbol, query),
    /**
     * Subscribe to missing-server hints pushed from main.  Returns an
     * unsubscribe function.  The callback fires at most once per extension
     * per session (main tombstones the hint after the first emission).
     */
    onMissingServer: (cb: (hint: LspMissingServerHint) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, hint: LspMissingServerHint): void => cb(hint);
      ipcRenderer.on(IPC.Lsp.MissingServer, handler);
      return () => ipcRenderer.removeListener(IPC.Lsp.MissingServer, handler);
    }
  },

  /**
   * Chat sessions — SQLite-backed multi-session persistence.
   */
  chatSessions: {
    list: (workspaceId: string | null): Promise<ChatSession[]> =>
      ipcRenderer.invoke(IPC.ChatSessions.List, workspaceId),
    create: (): Promise<ChatSession | null> =>
      ipcRenderer.invoke(IPC.ChatSessions.Create),
    switch: (chatId: string): Promise<{ running: boolean; partial: string }> =>
      ipcRenderer.invoke(IPC.ChatSessions.Switch, chatId),
    delete: (chatId: string): Promise<void> =>
      ipcRenderer.invoke(IPC.ChatSessions.Delete, chatId),
    rename: (chatId: string, title: string): Promise<void> =>
      ipcRenderer.invoke(IPC.ChatSessions.Rename, chatId, title),
    /** Message a live background session without switching to it. */
    sendTo: (chatId: string, text: string): Promise<{ ok: boolean; queued: boolean; error?: string }> =>
      ipcRenderer.invoke(IPC.ChatSessions.SendTo, chatId, text),
    /** Abort a running background session's turn without switching to it. */
    abortSession: (chatId: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke(IPC.ChatSessions.AbortSession, chatId),
    setArchived: (chatId: string, archived: boolean): Promise<void> =>
      ipcRenderer.invoke(IPC.ChatSessions.SetArchived, chatId, archived),
    generateTitle: (chatId: string): Promise<string | null> =>
      ipcRenderer.invoke(IPC.ChatSessions.GenerateTitle, chatId),
    exportMarkdown: (chatId: string): Promise<string> =>
      ipcRenderer.invoke(IPC.ChatSessions.ExportMarkdown, chatId),
    getHistory: (chatId: string): Promise<HistoryTurn[]> =>
      ipcRenderer.invoke(IPC.ChatSessions.GetHistory, chatId),
    getLastActive: (): Promise<string | null> =>
      ipcRenderer.invoke(IPC.ChatSessions.GetLastActive),
    search: (query: string, limit?: number): Promise<ChatSearchHit[]> =>
      ipcRenderer.invoke(IPC.ChatSessions.Search, query, limit),
    onChanged: (cb: (session: ChatSession) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, session: ChatSession): void =>
        cb(session);
      ipcRenderer.on(IPC.ChatSessions.Changed, handler);
      return () => ipcRenderer.off(IPC.ChatSessions.Changed, handler);
    },
    onRemoved: (cb: (chatId: string) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, chatId: string): void => cb(chatId);
      ipcRenderer.on(IPC.ChatSessions.Removed, handler);
      return () => ipcRenderer.off(IPC.ChatSessions.Removed, handler);
    }
  },

  /**
   * Snippets — user + workspace-level VSCode-compat snippet library.
   */
  snippets: {
    list: (): Promise<SnippetEntry[]> =>
      ipcRenderer.invoke(IPC.Snippets.List),
    save: (entry: SnippetEntry): Promise<void> =>
      ipcRenderer.invoke(IPC.Snippets.Save, entry),
    delete: (id: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Snippets.Delete, id),
    onChanged: (cb: (entries: SnippetEntry[]) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, entries: SnippetEntry[]): void =>
        cb(entries);
      ipcRenderer.on(IPC.Snippets.Changed, handler);
      return () => ipcRenderer.off(IPC.Snippets.Changed, handler);
    }
  },

  /**
   * Semantic index — embedding-backed code search pipeline.
   */
  index: {
    getStatus: (): Promise<IndexStatus> =>
      ipcRenderer.invoke(IPC.Index.Status),
    search: (query: string, k?: number): Promise<string[]> =>
      ipcRenderer.invoke(IPC.Index.Search, query, k),
    reindex: (): Promise<void> =>
      ipcRenderer.invoke(IPC.Index.Reindex),
    cancel: (): Promise<void> =>
      ipcRenderer.invoke(IPC.Index.Cancel),
    getSettings: (): Promise<EmbedderConfig> =>
      ipcRenderer.invoke(IPC.Index.GetSettings),
    setSettings: (config: EmbedderConfig | null): Promise<void> =>
      ipcRenderer.invoke(IPC.Index.SetSettings, config),
    addDocs: (url: string): Promise<{ chunks: number }> =>
      ipcRenderer.invoke(IPC.Index.AddDocs, url),
    listDocs: (): Promise<Array<{ url: string; chunks: number }>> =>
      ipcRenderer.invoke(IPC.Index.ListDocs),
    removeDocs: (url: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Index.RemoveDocs, url),
    onProgress: (cb: (progress: IndexProgress) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, progress: IndexProgress): void =>
        cb(progress);
      ipcRenderer.on(IPC.Index.Progress, handler);
      return () => ipcRenderer.off(IPC.Index.Progress, handler);
    },
    onError: (cb: (message: string) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, message: string): void =>
        cb(message);
      ipcRenderer.on(IPC.Index.Error, handler);
      return () => ipcRenderer.off(IPC.Index.Error, handler);
    }
  },

  /**
   * MCP server management — configure, start, stop, and monitor
   * Model Context Protocol servers wired into the agent.
   */
  mcp: {
    listServers: (): Promise<MCPServerConfig[]> =>
      ipcRenderer.invoke(IPC.Mcp.ListServers),
    saveServer: (config: MCPServerConfig): Promise<void> =>
      ipcRenderer.invoke(IPC.Mcp.SaveServer, config),
    deleteServer: (name: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Mcp.DeleteServer, name),
    restart: (name: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Mcp.RestartServer, name),
    /** Live state of every configured server (not an assumption). */
    statuses: (): Promise<MCPServerStatus[]> => ipcRenderer.invoke(IPC.Mcp.Statuses),
    /** The tools currently bridged into the agent's registry, by server. */
    listTools: (): Promise<import('@shared/types').McpToolSummary[]> =>
      ipcRenderer.invoke(IPC.Mcp.ListTools),
    onStatusUpdate: (cb: (status: MCPServerStatus) => void): (() => void) => {
      const handler = (
        _e: Electron.IpcRendererEvent,
        status: MCPServerStatus
      ): void => cb(status);
      ipcRenderer.on(IPC.Mcp.StatusUpdate, handler);
      return () => ipcRenderer.off(IPC.Mcp.StatusUpdate, handler);
    }
  },

  /**
   * Subagent dispatch — Phase 14D.
   * list returns a point-in-time snapshot; onUpdate subscribes to real-time
   * state changes broadcast by main after every status transition.
   */
  subagents: {
    list: (): Promise<SubagentSummary[]> =>
      ipcRenderer.invoke(IPC.Subagents.List),
    abort: (id: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Subagents.Abort, id),
    onUpdate: (cb: (summaries: SubagentSummary[]) => void): (() => void) => {
      const handler = (
        _e: Electron.IpcRendererEvent,
        summaries: SubagentSummary[]
      ): void => cb(summaries);
      ipcRenderer.on(IPC.Subagents.Update, handler);
      return () => ipcRenderer.off(IPC.Subagents.Update, handler);
    },
    onEvent: (
      cb: (payload: { subagentId: string; event: AgentEvent }) => void
    ): (() => void) => {
      const handler = (
        _e: Electron.IpcRendererEvent,
        payload: { subagentId: string; event: AgentEvent }
      ): void => cb(payload);
      ipcRenderer.on(IPC.Subagents.Event, handler);
      return () => ipcRenderer.off(IPC.Subagents.Event, handler);
    }
  },

  /**
   * Project DNA — workspace structural fingerprint (Phase 15C).
   * get returns cached DNA or null; run kicks off a fresh scan;
   * save persists user edits; onChanged subscribes to scan/save broadcasts.
   */
  brain: {
    status: (): Promise<BrainStatus> => ipcRenderer.invoke(IPC.Brain.Status),
    read: (): Promise<BrainSectionView[]> => ipcRenderer.invoke(IPC.Brain.Read),
    removeClaim: (section: string, text: string): Promise<boolean> => ipcRenderer.invoke(IPC.Brain.RemoveClaim, section, text),
    addNote: (section: 'pitfalls' | 'decisions', text: string, at?: { path: string; line: number }): Promise<number> =>
      ipcRenderer.invoke(IPC.Brain.AddNote, section, text, at),
    estimate: (): Promise<BrainBuildEstimate> => ipcRenderer.invoke(IPC.Brain.Estimate),
    build: (): Promise<BrainBuildReport> => ipcRenderer.invoke(IPC.Brain.Build),
    refresh: (): Promise<{ reanchored: number; stale: number; cleared: number }> =>
      ipcRenderer.invoke(IPC.Brain.Refresh),
    onChanged: (cb: (status: BrainStatus) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, status: BrainStatus): void => cb(status);
      ipcRenderer.on(IPC.Brain.Changed, handler);
      return () => ipcRenderer.off(IPC.Brain.Changed, handler);
    },
    pendingLessons: (): Promise<PendingLessons[]> => ipcRenderer.invoke(IPC.Brain.PendingLessons),
    acceptLessons: (taskId: string, indices: number[]): Promise<number> =>
      ipcRenderer.invoke(IPC.Brain.AcceptLessons, taskId, indices),
    onLessonsChanged: (cb: () => void): (() => void) => {
      const handler = (): void => cb();
      ipcRenderer.on(IPC.Brain.LessonsChanged, handler);
      return () => ipcRenderer.off(IPC.Brain.LessonsChanged, handler);
    }
  },

  dna: {
    get: (): Promise<ProjectDNA | null> =>
      ipcRenderer.invoke(IPC.DNA.Get),
    run: (): Promise<void> =>
      ipcRenderer.invoke(IPC.DNA.Run),
    save: (dna: ProjectDNA): Promise<void> =>
      ipcRenderer.invoke(IPC.DNA.Save, dna),
    onChanged: (cb: (dna: ProjectDNA) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, dna: ProjectDNA): void =>
        cb(dna);
      ipcRenderer.on(IPC.DNA.Changed, handler);
      return () => ipcRenderer.off(IPC.DNA.Changed, handler);
    }
  },

  /**
   * Skill engine — Phase 16A.
   * list/get/save/delete/execute are invoke; onChanged subscribes to
   * file-watcher broadcasts emitted by SkillLoader.
   */
  skills: {
    list: (): Promise<SkillSummary[]> =>
      ipcRenderer.invoke(IPC.Skills.List),
    get: (id: string): Promise<SkillEntry | null> =>
      ipcRenderer.invoke(IPC.Skills.Get, id),
    save: (id: string, frontmatter: SkillFrontmatter, body: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Skills.Save, id, frontmatter, body),
    delete: (id: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Skills.Delete, id),
    execute: (skillId: string, args: Record<string, string>): Promise<string> =>
      ipcRenderer.invoke(IPC.Skills.Execute, skillId, args),
    onChanged: (cb: (summaries: SkillSummary[]) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, summaries: SkillSummary[]): void =>
        cb(summaries);
      ipcRenderer.on(IPC.Skills.Changed, handler);
      return () => ipcRenderer.off(IPC.Skills.Changed, handler);
    }
  },

  /**
   * Custom agent CRUD — frontmatter+body markdown files under
   * .vellum/agents/ (project scope) or ~/.vellum/agents/ (user scope).
   * Build-in agent names are guarded server-side.
   */
  agents: {
    list: (): Promise<import('@shared/types').AgentDef[]> =>
      ipcRenderer.invoke(IPC.Agents.List),
    save: (
      payload: import('@shared/types').AgentSavePayload
    ): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke(IPC.Agents.Save, payload),
    delete: (name: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke(IPC.Agents.Delete, name),
    onChanged: (
      cb: (defs: import('@shared/types').AgentDef[]) => void
    ): (() => void) => {
      const handler = (
        _e: Electron.IpcRendererEvent,
        defs: import('@shared/types').AgentDef[]
      ): void => cb(defs);
      ipcRenderer.on(IPC.Agents.Changed, handler);
      return () => ipcRenderer.off(IPC.Agents.Changed, handler);
    }
  },


  /**
   * Composer — multi-file structured agent edits (Phase 19).
   * onRequest subscribes to plan broadcasts; respond ships the user's
   * decision back to main to resolve the pending tool promise.
   */
  composer: {
    /** Subscribe to incoming composer plan requests. Returns unsubscribe fn. */
    onRequest: (cb: (payload: ComposerRequestPayload) => void): (() => void) => {
      const handler = (
        _e: Electron.IpcRendererEvent,
        payload: ComposerRequestPayload
      ): void => cb(payload);
      ipcRenderer.on(IPC.Composer.Request, handler);
      return () => ipcRenderer.off(IPC.Composer.Request, handler);
    },
    /** Send the user's decision back to main; resolves the tool's pending promise. */
    respond: (payload: ComposerResponsePayload): Promise<void> =>
      ipcRenderer.invoke(IPC.Composer.Response, payload)
  },

  /**
   * Background task manager — Phase 20B.
   * Renderer lists tasks, dispatches new ones, aborts or merges them;
   * main broadcasts state snapshots and streamed output lines.
   */
  remote: {
    list: (): Promise<import('@shared/types').RemoteRunner[]> =>
      ipcRenderer.invoke(IPC.Remote.List),
    save: (payload: { name: string; url: string; token: string }): Promise<void> =>
      ipcRenderer.invoke(IPC.Remote.Save, payload),
    remove: (name: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Remote.Delete, name),
    run: (name: string, prompt: string): Promise<{ queued: boolean }> =>
      ipcRenderer.invoke(IPC.Remote.Run, name, prompt),
    watch: (name: string, prompt: string): Promise<import('@shared/types').RemoteOutcome> =>
      ipcRenderer.invoke(IPC.Remote.Watch, name, prompt),
    abort: (name: string): Promise<{ aborted: boolean }> =>
      ipcRenderer.invoke(IPC.Remote.Abort, name),
    peek: (name: string): Promise<{ title: string; updated: number; messageCount: number; lastAssistant: string | null }> =>
      ipcRenderer.invoke(IPC.Remote.Peek, name),
    fleets: (): Promise<import('@shared/types').RemoteFleet[]> =>
      ipcRenderer.invoke(IPC.Remote.Fleets),
    sendTask: (
      name: string,
      request: import('@shared/types').RemoteTaskRequest
    ): Promise<import('@shared/types').BackgroundTaskSummary> =>
      ipcRenderer.invoke(IPC.Remote.SendTask, name, request),
    taskDiff: (name: string, id: string): Promise<{ branch: string; shortstat: string; diff: string }> =>
      ipcRenderer.invoke(IPC.Remote.TaskDiff, name, id),
    taskAbort: (name: string, id: string): Promise<{ aborted: boolean }> =>
      ipcRenderer.invoke(IPC.Remote.TaskAbort, name, id),
    taskOpenPr: (name: string, id: string): Promise<string> =>
      ipcRenderer.invoke(IPC.Remote.TaskOpenPr, name, id),
    taskDiscard: (name: string, id: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Remote.TaskDiscard, name, id),
    taskTranscript: (name: string, chatId: string): Promise<import('@shared/types').HistoryTurn[]> =>
      ipcRenderer.invoke(IPC.Remote.TaskTranscript, name, chatId),
    probe: (payload: { name: string; url: string; token: string }): Promise<import('@shared/types').RunnerProbe> =>
      ipcRenderer.invoke(IPC.Remote.Probe, payload),
    taskBring: (name: string, id: string): Promise<{ branch: string; commits: number }> =>
      ipcRenderer.invoke(IPC.Remote.TaskBring, name, id),
    taskApply: (name: string, id: string, files?: string[]): Promise<{ files: number }> =>
      ipcRenderer.invoke(IPC.Remote.TaskApply, name, id, files),
    taskTell: (name: string, id: string, text: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Remote.TaskTell, name, id, text),
    taskRetry: (name: string, id: string): Promise<import('@shared/types').BackgroundTaskSummary> =>
      ipcRenderer.invoke(IPC.Remote.TaskRetry, name, id),
    tidy: (name: string): Promise<{ removed: number; kept: number }> => ipcRenderer.invoke(IPC.Remote.Tidy, name),
    sentinelGet: (name: string): Promise<SentinelView> => ipcRenderer.invoke(IPC.Remote.SentinelGet, name),
    sentinelCall: (name: string, call: RunnerSentinelCall): Promise<SentinelView> => ipcRenderer.invoke(IPC.Remote.SentinelCall, name, call),
  },

  suggestions: {
    /** invoke(): SuggestedTask[] — welcome-screen chips from churn + git status. */
    get: (): Promise<import('@shared/types').SuggestedTask[]> =>
      ipcRenderer.invoke(IPC.Suggestions.Get),
  },

  background: {
    /** invoke(): BackgroundTaskSummary[] */
    list: (): Promise<BackgroundTaskSummary[]> =>
      ipcRenderer.invoke(IPC.Background.List),
    /** invoke(req): BackgroundTaskSummary — creates and queues a new task. */
    dispatch: (req: BackgroundDispatchRequest): Promise<BackgroundTaskSummary> =>
      ipcRenderer.invoke(IPC.Background.Dispatch, req),
    /** invoke(id): void */
    abort: (id: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Background.Abort, id),
    /** invoke(id): void — merge worktree branch into the current branch. */
    apply: (id: string, files?: string[]): Promise<{ files: number }> => ipcRenderer.invoke(IPC.Background.Apply, id, files),
    tell: (id: string, text: string): Promise<void> => ipcRenderer.invoke(IPC.Background.Tell, id, text),
    retry: (id: string): Promise<import('@shared/types').BackgroundTaskSummary> => ipcRenderer.invoke(IPC.Background.Retry, id),
    tidy: (): Promise<{ removed: number; kept: number }> => ipcRenderer.invoke(IPC.Background.Tidy),
    openTerminal: (id: string): Promise<{ sessionId: string }> => ipcRenderer.invoke(IPC.Background.OpenTerminal, id),
    mergeReady: (): Promise<{ merged: number; stoppedAt?: { taskId: string; reason: string } }> => ipcRenderer.invoke(IPC.Background.MergeReady),
    undoMerge: (id: string): Promise<void> => ipcRenderer.invoke(IPC.Background.UndoMerge, id),
    judgeAttempts: (group: string): Promise<{ taskId: string; why: string }> => ipcRenderer.invoke(IPC.Background.JudgeAttempts, group),
    askAboutTask: (id: string, question: string): Promise<string> => ipcRenderer.invoke(IPC.Background.AskAboutTask, id, question),
    onOpenFromNotification: (cb: (target: import('@shared/types').NotificationTarget) => void): (() => void) => {
      const listener = (_e: Electron.IpcRendererEvent, target: import('@shared/types').NotificationTarget): void => cb(target);
      ipcRenderer.on(IPC.Background.OpenFromNotification, listener);
      return () => ipcRenderer.removeListener(IPC.Background.OpenFromNotification, listener);
    },
    preview: (id: string): Promise<import('@shared/types').TaskPreviewResult> => ipcRenderer.invoke(IPC.Background.Preview, id),
    stopPreview: (id: string): Promise<void> => ipcRenderer.invoke(IPC.Background.StopPreview, id),
    merge: (id: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Background.Merge, id),
    /** invoke(id): review a worktree task's changes before merging. */
    diff: (id: string): Promise<{ branch: string; shortstat: string; diff: string }> =>
      ipcRenderer.invoke(IPC.Background.Diff, id),
    /** invoke(id): open a PR from a finished task's branch; returns URL. */
    openPR: (id: string): Promise<string> =>
      ipcRenderer.invoke(IPC.Background.OpenPR, id),
    /** invoke(id): push a /fix-pr task's commits to its pull request. */
    pushToPr: (id: string): Promise<{ branch: string }> =>
      ipcRenderer.invoke(IPC.Background.PushToPr, id),
    /** invoke(id): remove a finished attempt's worktree and branch. */
    discard: (id: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Background.Discard, id),
    /** Subscribe to task-list snapshot broadcasts. Returns unsubscribe fn. */
    onUpdate: (cb: (tasks: BackgroundTaskSummary[]) => void): (() => void) => {
      const handler = (
        _e: Electron.IpcRendererEvent,
        tasks: BackgroundTaskSummary[]
      ): void => cb(tasks);
      ipcRenderer.on(IPC.Background.Update, handler);
      return () => ipcRenderer.off(IPC.Background.Update, handler);
    },
    /** Subscribe to per-task output line broadcasts. Returns unsubscribe fn. */
    onOutput: (cb: (payload: { id: string; line: string }) => void): (() => void) => {
      const handler = (
        _e: Electron.IpcRendererEvent,
        payload: { id: string; line: string }
      ): void => cb(payload);
      ipcRenderer.on(IPC.Background.Output, handler);
      return () => ipcRenderer.off(IPC.Background.Output, handler);
    }
  },
  automations: {
    list: (): Promise<AutomationView[]> => ipcRenderer.invoke(IPC.Automations.List),
    save: (draft: AutomationDraft): Promise<AutomationSaveResult> => ipcRenderer.invoke(IPC.Automations.Save, draft),
    remove: (id: string): Promise<boolean> => ipcRenderer.invoke(IPC.Automations.Remove, id),
    setEnabled: (id: string, enabled: boolean): Promise<AutomationView | null> =>
      ipcRenderer.invoke(IPC.Automations.SetEnabled, id, enabled),
    runNow: (id: string): Promise<AutomationView | null> => ipcRenderer.invoke(IPC.Automations.RunNow, id),
    onChanged: (cb: () => void): (() => void) => {
      const handler = (): void => cb();
      ipcRenderer.on(IPC.Automations.Changed, handler);
      return () => ipcRenderer.off(IPC.Automations.Changed, handler);
    },
  },

  /** The repository sentinel — a standing goal and its proposals. */
  sentinel: {
    get: (): Promise<SentinelView> => ipcRenderer.invoke(IPC.Sentinel.Get),
    save: (config: Partial<SentinelConfig>): Promise<SentinelSaveResult> => ipcRenderer.invoke(IPC.Sentinel.Save, config),
    patrolNow: (): Promise<SentinelView> => ipcRenderer.invoke(IPC.Sentinel.PatrolNow),
    goalIdeas: (): Promise<SentinelGoalIdea[]> => ipcRenderer.invoke(IPC.Sentinel.GoalIdeas),
    history: (): Promise<SentinelProposal[]> => ipcRenderer.invoke(IPC.Sentinel.History),
    rest: (rest: boolean): Promise<SentinelView> => ipcRenderer.invoke(IPC.Sentinel.Rest, rest),
    start: (id: string, edit?: SentinelProposalEdit): Promise<SentinelView> => ipcRenderer.invoke(IPC.Sentinel.Start, id, edit),
    send: (id: string, runner: string, edit?: SentinelProposalEdit): Promise<SentinelView> => ipcRenderer.invoke(IPC.Sentinel.Send, id, runner, edit),
    dismiss: (id: string, reason: SentinelDismissReason): Promise<SentinelView> => ipcRenderer.invoke(IPC.Sentinel.Dismiss, id, reason),
    unmute: (source: SentinelSource): Promise<SentinelView> => ipcRenderer.invoke(IPC.Sentinel.Unmute, source),
    onChanged: (cb: (view: SentinelView) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, view: SentinelView): void => cb(view);
      ipcRenderer.on(IPC.Sentinel.Changed, handler);
      return () => ipcRenderer.off(IPC.Sentinel.Changed, handler);
    },
  },

  /**
   * Snapshot store — per-turn workspace state for temporal rewind (Phase 22A).
   * list/get/capture/restore/compare are invoke.
   */
  snapshots: {
    list: (chatId: string): Promise<SnapshotSummary[]> =>
      ipcRenderer.invoke(IPC.Snapshots.List, chatId),
    get: (id: string): Promise<SnapshotSummary | null> =>
      ipcRenderer.invoke(IPC.Snapshots.Get, id),
    capture: (chatId: string): Promise<SnapshotSummary> =>
      ipcRenderer.invoke(IPC.Snapshots.Capture, chatId),
    restore: (snapshotId: string): Promise<RestoreOutcome> =>
      ipcRenderer.invoke(IPC.Snapshots.Restore, snapshotId),
    compare: (snapshotIdA: string, snapshotIdB: string): Promise<FileChangeSummary[]> =>
      ipcRenderer.invoke(IPC.Snapshots.Compare, snapshotIdA, snapshotIdB)
  },

  /**
   * Dependency graph — import-based codebase map (Phase 23A).
   * get returns the current graph (or null); build forces a full rebuild;
   * onUpdated subscribes to incremental-update broadcasts.
   */
  graph: {
    /** invoke(): DependencyGraph | null */
    get: (): Promise<DependencyGraph | null> =>
      ipcRenderer.invoke(IPC.Graph.Get),
    /** invoke(): void — force a full rebuild */
    build: (): Promise<void> =>
      ipcRenderer.invoke(IPC.Graph.Build),
    /** Subscribe to graph update broadcasts. Returns unsubscribe fn. */
    onUpdated: (cb: (graph: DependencyGraph | null) => void): (() => void) => {
      const handler = (
        _e: Electron.IpcRendererEvent,
        graph: DependencyGraph | null
      ): void => cb(graph);
      ipcRenderer.on(IPC.Graph.Updated, handler);
      return () => ipcRenderer.off(IPC.Graph.Updated, handler);
    }
  },

  /**
   * Staged verification — Phase 24A.
   * run kicks off all enabled stages; cancel aborts in-flight;
   * getConfig/setConfig persist per user; onStageUpdate streams live progress.
   */
  verify: {
    /** Advisory post-turn typecheck outcome. Broadcast only on FAILURE, and
     *  only to the renderer — the agent is never told, by design. */
    onTurnCheck: (
      cb: (p: { stage: string; errorCount: number | null; chatId: string | null }) => void
    ): (() => void) => {
      const handler = (
        _e: Electron.IpcRendererEvent,
        p: { stage: string; errorCount: number | null; chatId: string | null }
      ): void => cb(p);
      ipcRenderer.on(IPC.Verify.TurnCheck, handler);
      return () => ipcRenderer.off(IPC.Verify.TurnCheck, handler);
    },
    /** invoke(filePathContext?: string[]): VerifyResult[] */
    run: (filePathContext?: string[]): Promise<VerifyResult[]> =>
      ipcRenderer.invoke(IPC.Verify.Run, filePathContext),
    /** invoke(): void — abort the in-flight verification run. */
    cancel: (): Promise<void> =>
      ipcRenderer.invoke(IPC.Verify.Cancel),
    /** invoke(): VerifyConfig */
    getConfig: (): Promise<VerifyConfig> =>
      ipcRenderer.invoke(IPC.Verify.GetConfig),
    /** invoke(config: VerifyConfig): void */
    setConfig: (config: VerifyConfig): Promise<void> =>
      ipcRenderer.invoke(IPC.Verify.SetConfig, config),
    /** Subscribe to per-stage progress broadcasts. Returns unsubscribe fn. */
    onStageUpdate: (cb: (result: VerifyResult) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, result: VerifyResult): void => cb(result);
      ipcRenderer.on(IPC.Verify.StageUpdate, handler);
      return () => ipcRenderer.off(IPC.Verify.StageUpdate, handler);
    },
  },

  /**
   * Build watcher — subscribes to error-detection broadcasts from monitored
   * dev-server / test-runner sessions. Phase 24B.
   */
  watcher: {
    /** Subscribe to build-error broadcasts. Returns unsubscribe fn. */
    onErrorDetected: (cb: (event: WatcherErrorEvent) => void): (() => void) => {
      const handler = (
        _e: Electron.IpcRendererEvent,
        event: WatcherErrorEvent
      ): void => cb(event);
      ipcRenderer.on(IPC.Watcher.ErrorDetected, handler);
      return () => ipcRenderer.off(IPC.Watcher.ErrorDetected, handler);
    }
  },

  /**
   * Audit trail — Phase 25B.
   * exportSession returns the markdown audit for a session;
   * saveAs opens a native save dialog and writes the file to disk.
   */
  audit: {
    /** invoke(sessionId?: string): string — markdown audit. */
    exportSession: (sessionId?: string): Promise<string> =>
      ipcRenderer.invoke(IPC.Audit.ExportSession, sessionId),
    /** invoke(sessionId?: string): { saved: boolean; filePath?: string } */
    saveAs: (sessionId?: string): Promise<{ saved: boolean; filePath?: string }> =>
      ipcRenderer.invoke(IPC.Audit.SaveAs, sessionId)
  },

  /**
   * Architecture rules engine — Phase 25A.
   * getConfig / setConfig persist .vellum/architecture.yaml;
   * validate runs rules against the workspace or specific paths;
   * onChanged subscribes to file-watcher broadcasts.
   */
  architecture: {
    getConfig: (): Promise<ArchitectureLoaded> =>
      ipcRenderer.invoke(IPC.Architecture.GetConfig),
    setConfig: (config: ArchitectureConfig): Promise<void> =>
      ipcRenderer.invoke(IPC.Architecture.SetConfig, config),
    validate: (paths?: string[]): Promise<ArchRuleViolation[]> =>
      ipcRenderer.invoke(IPC.Architecture.Validate, paths),
    onChanged: (cb: (loaded: ArchitectureLoaded) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, loaded: ArchitectureLoaded): void =>
        cb(loaded);
      ipcRenderer.on(IPC.Architecture.Changed, handler);
      return () => ipcRenderer.off(IPC.Architecture.Changed, handler);
    }
  },

  /**
   * Recipes — multi-step agent workflow store (Phase 27A).
   */
  recipes: {
    list: (): Promise<Recipe[]> =>
      ipcRenderer.invoke(IPC.Recipes.List),
    get: (id: string): Promise<Recipe | null> =>
      ipcRenderer.invoke(IPC.Recipes.Get, id),
    save: (recipe: Omit<Recipe, 'createdAt' | 'updatedAt'>): Promise<Recipe> =>
      ipcRenderer.invoke(IPC.Recipes.Save, recipe),
    delete: (id: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Recipes.Delete, id),
  },

  /**
   * Auto-updater — electron-updater bridge.
   * check/download/installNow/getState are invoke;
   * onStateChanged subscribes to main → renderer broadcast.
   */
  updater: {
    /** invoke(): UpdateState — triggers an update check. */
    check: (): Promise<UpdateState> =>
      ipcRenderer.invoke(IPC.Updater.Check),
    /** invoke(): UpdateState — starts downloading the available update. */
    download: (): Promise<UpdateState> =>
      ipcRenderer.invoke(IPC.Updater.Download),
    /** invoke(): void — quits and installs the downloaded update. */
    installNow: (): Promise<void> =>
      ipcRenderer.invoke(IPC.Updater.InstallNow),
    /** invoke(): UpdateState — returns the current updater state. */
    getState: (): Promise<UpdateState> =>
      ipcRenderer.invoke(IPC.Updater.GetState),
    /** Subscribe to updater state change broadcasts. Returns unsubscribe fn. */
    onStateChanged: (cb: (state: UpdateState) => void): (() => void) => {
      const listener = (_e: unknown, state: UpdateState): void => cb(state);
      ipcRenderer.on(IPC.Updater.StateChanged, listener);
      return () => ipcRenderer.off(IPC.Updater.StateChanged, listener);
    }
  },

  /**
   * Custom protocol — vellum:// deep link activation events.
   * onDeepLink subscribes to parsed deep link broadcasts from main.
   * Returns an unsubscribe function.
   */
  protocol: {
    onDeepLink: (cb: (link: DeepLink) => void): (() => void) => {
      const listener = (_e: unknown, link: DeepLink): void => cb(link);
      ipcRenderer.on(IPC.Protocol.DeepLink, listener);
      return () => ipcRenderer.off(IPC.Protocol.DeepLink, listener);
    }
  },

  /**
   * PR sidebar — GitHub CLI queries for Worker A (Phase 26B).
   * All methods invoke main-side handlers backed by GhService.
   */
  pr: {
    /** invoke(): boolean — true if gh CLI is installed. */
    available: (): Promise<boolean> =>
      ipcRenderer.invoke(IPC.Pr.Available),
    /** invoke({message}): commit all (secret-gated), branch if on main, push, open draft PR. */
    ship: (payload: { message: string }): Promise<{ branch: string; hash: string; number: number; url: string }> =>
      ipcRenderer.invoke(IPC.Pr.Ship, payload),
    /** invoke(opts?): GhPR[] — list pull requests. */
    list: (opts?: { state?: 'open' | 'closed' | 'all'; limit?: number }): Promise<GhPR[]> =>
      ipcRenderer.invoke(IPC.Pr.List, opts),
    /** invoke(numberOrUrl): GhPR — view a single PR with full details. */
    view: (numberOrUrl: number | string): Promise<GhPR> =>
      ipcRenderer.invoke(IPC.Pr.View, numberOrUrl),
    /** invoke(number): string — unified diff text for the PR. */
    diff: (number: number): Promise<string> =>
      ipcRenderer.invoke(IPC.Pr.Diff, number),
    /** invoke(number): GhCheckRun[] — CI checks for the PR. */
    checks: (number: number): Promise<GhCheckRun[]> =>
      ipcRenderer.invoke(IPC.Pr.Checks, number),
    /** invoke(): string | null — currently-authenticated GH login, or null. Cached in main. */
    currentUser: (): Promise<string | null> =>
      ipcRenderer.invoke(IPC.Pr.CurrentUser)
  },

  /**
   * Crash reporting — a local JSONL log, read by `vellum doctor`.
   *
   * There was a fourth method, `send`, behind which `sendRemote` was a
   * `// TODO` returning `{ok: false}` forever. Four layers of wiring for a
   * capability with no endpoint, no consent surface and no service to
   * receive it — removed 2026-09-21 rather than left as a promise.
   */
  crash: {
    record: (report: Omit<CrashReport, 'id' | 'ts'>): Promise<CrashReport> =>
      ipcRenderer.invoke(IPC.Crash.Record, report),
    list: (): Promise<CrashReport[]> =>
      ipcRenderer.invoke(IPC.Crash.List),
    clear: (): Promise<void> =>
      ipcRenderer.invoke(IPC.Crash.Clear),
  },

  /**
   * License validation + tier management.
   * getStatus / activate / deactivate are invoke;
   * onStatusChanged subscribes to tier-change broadcasts from main.
   */
  license: {
    /** invoke(): LicenseStatus */
    getStatus: (): Promise<LicenseStatus> =>
      ipcRenderer.invoke(IPC.License.GetStatus),
    /** invoke(token): { ok: true; payload } | { ok: false; error } */
    activate: (token: string): Promise<{ ok: true; payload: LicensePayload } | { ok: false; error: string }> =>
      ipcRenderer.invoke(IPC.License.Activate, token),
    /** invoke(): LicenseStatus */
    deactivate: (): Promise<LicenseStatus> =>
      ipcRenderer.invoke(IPC.License.Deactivate),
    /** Subscribe to tier-change broadcasts. Returns unsubscribe fn. */
    onStatusChanged: (cb: (status: LicenseStatus) => void): (() => void) => {
      const listener = (_e: unknown, s: LicenseStatus): void => cb(s);
      ipcRenderer.on(IPC.License.StatusChanged, listener);
      return () => ipcRenderer.off(IPC.License.StatusChanged, listener);
    }
  },

  /**
   * Signing this install in to an account. `start` returns as soon as there is
   * a code to show; the outcome arrives on onStateChanged, because the person
   * finishes the sign-in in a browser.
   */
  account: {
    start: (): Promise<AccountPhase> => ipcRenderer.invoke(IPC.Account.Start),
    cancel: (): Promise<void> => ipcRenderer.invoke(IPC.Account.Cancel),
    signOut: (): Promise<void> => ipcRenderer.invoke(IPC.Account.SignOut),
    getState: (): Promise<AccountSnapshot> => ipcRenderer.invoke(IPC.Account.GetState),
    onStateChanged: (cb: (snapshot: AccountSnapshot) => void): (() => void) => {
      const listener = (_e: unknown, s: AccountSnapshot): void => cb(s);
      ipcRenderer.on(IPC.Account.StateChanged, listener);
      return () => ipcRenderer.off(IPC.Account.StateChanged, listener);
    }
  },

  /**
   * Permission modes — controls how aggressively the agent auto-approves tool calls.
   * getMode / setMode are invoke; onModeChanged subscribes to main → renderer broadcasts.
   */
  permissions: {
    /** invoke(): PermissionMode — returns the current permission mode. */
    getMode: (): Promise<PermissionMode> =>
      ipcRenderer.invoke(IPC.Permissions.GetMode),
    /** invoke(mode): PermissionMode — sets the mode and answers with the
     *  one now IN FORCE, which differs when an org policy locks it. */
    setMode: (mode: PermissionMode): Promise<PermissionMode> =>
      ipcRenderer.invoke(IPC.Permissions.SetMode, mode),
    /** Subscribe to mode-change broadcasts. Returns unsubscribe fn. */
    onModeChanged: (cb: (mode: PermissionMode) => void): (() => void) => {
      const listener = (_e: unknown, mode: PermissionMode): void => cb(mode);
      ipcRenderer.on(IPC.Permissions.ModeChanged, listener);
      return () => ipcRenderer.off(IPC.Permissions.ModeChanged, listener);
    }
  },

  /**
   * Permission rules — fine-grained allow/deny overrides for tool invocations.
   * getAll / saveGlobal / saveWorkspace are invoke; onChanged subscribes to
   * broadcasts emitted after every save.
   */
  permissionRules: {
    /** invoke(): PermissionRuleSet — returns both global and workspace rule lists. */
    getAll: (): Promise<PermissionRuleSet> =>
      ipcRenderer.invoke(IPC.PermissionRules.GetAll),
    /** invoke(rules): void — persist global-scoped rules. */
    saveGlobal: (rules: Array<Omit<PermissionRule, 'source'>>): Promise<void> =>
      ipcRenderer.invoke(IPC.PermissionRules.SaveGlobal, rules),
    /** invoke(rules): void — persist workspace-scoped rules. */
    saveWorkspace: (rules: Array<Omit<PermissionRule, 'source'>>): Promise<void> =>
      ipcRenderer.invoke(IPC.PermissionRules.SaveWorkspace, rules),
    /** Subscribe to rule-set change broadcasts. Returns unsubscribe fn. */
    onChanged: (cb: (ruleSet: PermissionRuleSet) => void): (() => void) => {
      const listener = (_e: unknown, ruleSet: PermissionRuleSet): void => cb(ruleSet);
      ipcRenderer.on(IPC.PermissionRules.Changed, listener);
      return () => ipcRenderer.off(IPC.PermissionRules.Changed, listener);
    }
  },

  /**
   * Privacy — local-only egress gate, secret redaction, and test-redact preview.
   * get/save are invoke; onChanged subscribes to main → renderer broadcasts.
   */
  privacy: {
    /** invoke(): PrivacySettings */
    get: (): Promise<PrivacySettings> =>
      ipcRenderer.invoke(IPC.Privacy.Get),
    /** invoke(patch): void — persist partial settings update. */
    save: (patch: Partial<PrivacySettings>): Promise<void> =>
      ipcRenderer.invoke(IPC.Privacy.Save, patch),
    /** Subscribe to privacy settings change broadcasts. Returns unsubscribe fn. */
    onChanged: (cb: (settings: PrivacySettings) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, settings: PrivacySettings): void =>
        cb(settings);
      ipcRenderer.on(IPC.Privacy.Changed, handler);
      return () => ipcRenderer.off(IPC.Privacy.Changed, handler);
    },
    /** invoke(text): RedactionResult — preview redaction without saving. */
    testRedact: (text: string): Promise<RedactionResult> =>
      ipcRenderer.invoke(IPC.Privacy.TestRedact, text)
  },

  /**
   * LLM audit log — privacy-focused record of every outbound LLM request.
   * Only metadata + sha256 of prompt content is stored — never prompt text.
   */
  taskPlans: {
    start: (plan: TaskPlan): Promise<TaskPlan> => ipcRenderer.invoke(IPC.TaskPlans.Start, plan),
    list: (): Promise<TaskPlan[]> => ipcRenderer.invoke(IPC.TaskPlans.List),
    mergeAll: (planId: string): Promise<{ merged: number }> => ipcRenderer.invoke(IPC.TaskPlans.MergeAll, planId),
  },
  modelReport: {
    /** invoke(): ModelHabitRow[] — what the harness repaired, per model. */
    habits: (): Promise<ModelHabitRow[]> => ipcRenderer.invoke(IPC.ModelReport.Habits),
  },
  llmAudit: {
    /** invoke(opts?): AuditLLMRequest[] — most recent first. */
    list: (opts?: { limit?: number; sinceTs?: number }): Promise<AuditLLMRequest[]> =>
      ipcRenderer.invoke(IPC.LLMAudit.List, opts),
    /** invoke(): void — deletes llm-audit.jsonl. */
    clear: (): Promise<void> =>
      ipcRenderer.invoke(IPC.LLMAudit.Clear),
    /** invoke(): string — full JSON export. */
    exportJson: (): Promise<string> =>
      ipcRenderer.invoke(IPC.LLMAudit.ExportJson),
    /** invoke(): string — CSV export. */
    exportCsv: (): Promise<string> =>
      ipcRenderer.invoke(IPC.LLMAudit.ExportCsv)
  },

  /**
   * Plugin host — local plugin system (Phase 29A).
   * list/setEnabled/uninstall/install are invoke; onChanged subscribes to
   * state broadcasts; getThemeFiles fetches CSS paths for theme injection.
   */
  plugins: {
    /** invoke(): InstalledPlugin[] */
    list: (): Promise<InstalledPlugin[]> =>
      ipcRenderer.invoke(IPC.Plugins.List),
    /** invoke(id, enabled): void */
    setEnabled: (id: string, enabled: boolean): Promise<void> =>
      ipcRenderer.invoke(IPC.Plugins.SetEnabled, id, enabled),
    /** invoke(id): void — removes plugin folder from disk. */
    uninstall: (id: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Plugins.Uninstall, id),
    /**
     * invoke(opts): { ok, error? }
     *
     * Install a plugin from one of:
     *   - { folderPath }  — local directory on disk
     *   - { zipPath }     — .zip archive path on disk
     *   - { zipData }     — .zip content as ArrayBuffer (e.g. from fetch())
     */
    install: (
      opts: { folderPath?: string; zipPath?: string; zipData?: ArrayBuffer }
    ): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke(IPC.Plugins.Install, opts),
    /** invoke(): string[] — absolute paths of enabled plugin theme CSS files. */
    getThemeFiles: (): Promise<string[]> =>
      ipcRenderer.invoke(IPC.Plugins.GetThemeFiles),
    /** invoke(): PluginCommandContribution[] — declarative slash commands
     *  contributed by every enabled plugin. */
    getCommands: (): Promise<PluginCommandContribution[]> =>
      ipcRenderer.invoke(IPC.Plugins.GetCommands),
    /** invoke(): boolean — open the plugins folder in the OS file manager. */
    openFolder: (): Promise<boolean> =>
      ipcRenderer.invoke(IPC.Plugins.OpenFolder),
    /** Subscribe to plugin list change broadcasts. Returns unsubscribe fn. */
    onChanged: (cb: (plugins: InstalledPlugin[]) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, plugins: InstalledPlugin[]): void =>
        cb(plugins);
      ipcRenderer.on(IPC.Plugins.Changed, handler);
      return () => ipcRenderer.off(IPC.Plugins.Changed, handler);
    }
  },

  /**
   * Plugin marketplace — remote registry browser + tarball install pipeline.
   * fetch returns cached or fresh registry; refresh forces a re-fetch;
   * install downloads, verifies, extracts, and registers a plugin.
   */
  marketplace: {
    /** invoke(opts?: { force?: boolean }): MarketplaceRegistry */
    fetch: (opts?: { force?: boolean }): Promise<MarketplaceRegistry> =>
      ipcRenderer.invoke(IPC.Marketplace.Fetch, opts),
    /** invoke(): MarketplaceRegistry — forces a fresh network fetch. */
    refresh: (): Promise<MarketplaceRegistry> =>
      ipcRenderer.invoke(IPC.Marketplace.Refresh),
    /** invoke(listing): void — download, verify, extract, and register. */
    install: (listing: MarketplaceListing): Promise<void> =>
      ipcRenderer.invoke(IPC.Marketplace.Install, listing)
  },

  /**
   * Org policy — enterprise fleet management (Phase 30A).
   * get returns the resolved policy + locks; reload re-reads from disk;
   * onChanged subscribes to main → renderer broadcasts.
   */
  orgPolicy: {
    /** invoke(): ResolvedOrgPolicy */
    get: (): Promise<ResolvedOrgPolicy> =>
      ipcRenderer.invoke(IPC.OrgPolicy.Get),
    /** invoke(): ResolvedOrgPolicy — re-reads from disk. */
    reload: (): Promise<ResolvedOrgPolicy> =>
      ipcRenderer.invoke(IPC.OrgPolicy.Reload),
    /** Subscribe to policy change broadcasts. Returns unsubscribe fn. */
    onChanged: (cb: (policy: ResolvedOrgPolicy) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, policy: ResolvedOrgPolicy): void =>
        cb(policy);
      ipcRenderer.on(IPC.OrgPolicy.Changed, handler);
      return () => ipcRenderer.off(IPC.OrgPolicy.Changed, handler);
    }
  },

  /**
   * Spend limits — daily/monthly token budget caps.
   * getStatus returns current usage + block state;
   * setLimits persists new caps; onChanged subscribes to live updates.
   */
  spend: {
    /** invoke(): SpendStatus */
    getStatus: (): Promise<SpendStatus> =>
      ipcRenderer.invoke(IPC.Spend.GetStatus),
    /** invoke(patch): void — update one or more limit fields. */
    setLimits: (patch: Partial<SpendLimits>): Promise<void> =>
      ipcRenderer.invoke(IPC.Spend.SetLimits, patch),
    /** Subscribe to spend status change broadcasts. Returns unsubscribe fn. */
    onChanged: (cb: (status: SpendStatus) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, status: SpendStatus): void => cb(status);
      ipcRenderer.on(IPC.Spend.Changed, handler);
      return () => ipcRenderer.off(IPC.Spend.Changed, handler);
    },
    /** invoke(window): SpendBreakdown — per-model / per-chat / per-tool breakdown. */
    breakdown: (spendWindow: SpendWindow): Promise<SpendBreakdown> =>
      ipcRenderer.invoke(IPC.Spend.Breakdown, spendWindow),
    /** invoke(days): SpendDayPoint[] — daily UTC token-usage series. */
    dailySeries: (days: number): Promise<SpendDayPoint[]> =>
      ipcRenderer.invoke(IPC.Spend.DailySeries, days),
  },

  /**
   * Vellum Pulse — live operational dashboard snapshot.
   * getSnapshot returns the current PulseSnapshot; onChanged subscribes to
   * Served on demand — the dashboard that consumed the broadcasts is gone.
   */
  pulse: {
    /** invoke(): PulseSnapshot — synchronous point-in-time snapshot. */
    getSnapshot: (): Promise<PulseSnapshot> =>
      ipcRenderer.invoke(IPC.Pulse.GetSnapshot),
  },

  /**
   * Process-wide app settings (hardware acceleration, etc.). Changes apply
   * on next app launch — main reads the file once before whenReady().
   */

  snippet: {
    /** Apply a chat code block to its file via the diff-approval queue. */
    apply: (path: string, content: string): Promise<{ applied: boolean; noop?: boolean }> =>
      ipcRenderer.invoke(IPC.Snippet.Apply, path, content),
  },

  preview: {
    /** Dev-server URLs sniffed from terminal output (newest first). */
    devServers: (): Promise<string[]> => ipcRenderer.invoke(IPC.Preview.DevServers),
    /** Report the active preview (URL + console errors) to the agent context. */
    reportState: (state: { url: string | null; errors: string[] }): void =>
      ipcRenderer.send(IPC.Preview.ReportState, state),
    /** Open the page on screen in the OS browser. A refusal says why. */
    openExternal: (url: string): Promise<ExternalOpenResult> =>
      ipcRenderer.invoke(IPC.Preview.OpenExternal, url),
  },

  /** The running install. */
  app: {
    /** invoke(): string — the app version reported by the main process. */
    version: (): Promise<string> => ipcRenderer.invoke(IPC.App.Version),
  },

  appSettings: {
    get: (): Promise<AppSettings> => ipcRenderer.invoke(IPC.AppSettings.Get),
    set: (patch: Partial<AppSettings>): Promise<AppSettings> =>
      ipcRenderer.invoke(IPC.AppSettings.Set, patch),
  },

  /**
   * UI shell controls handled entirely in the renderer's frame. setZoomFactor
   * scales the whole interface like Ctrl+/Ctrl-, without the clipping a CSS
   * `zoom` on the height-locked root would cause. Drives the Font Size setting.
   */
  ui: {
    setZoomFactor: (factor: number): void => webFrame.setZoomFactor(factor),
  },

  /**
   * Terminal AI — NL → shell command, stderr → explanation. Both return
   * null when no provider is configured.
   */
  terminalAI: {
    suggest: (
      prompt: string,
      ctx?: { cwd?: string; history?: string[] }
    ): Promise<string | null> =>
      ipcRenderer.invoke(IPC.TerminalAI.Suggest, prompt, ctx),
    explain: (
      stderr: string,
      ctx?: { command?: string; cwd?: string }
    ): Promise<string | null> =>
      ipcRenderer.invoke(IPC.TerminalAI.Explain, stderr, ctx),
  },

  /**
   * VSIX extension loader — themes, grammars, and snippets only.
   * No extension host; pure data-file contributions.
   */
  extensions: {
    /** invoke(): InstalledExtension[] */
    list: (): Promise<InstalledExtension[]> =>
      ipcRenderer.invoke(IPC.Extensions.List),
    /** invoke({ zipPath } | { zipData }): ExtensionInstallResult */
    install: (
      opts: { zipPath?: string; zipData?: ArrayBuffer }
    ): Promise<ExtensionInstallResult> =>
      ipcRenderer.invoke(IPC.Extensions.Install, opts),
    /** invoke(extensionId): ExtensionInstallResult — download from Open VSX. */
    installFromMarketplace: (extensionId: string): Promise<ExtensionInstallResult> =>
      ipcRenderer.invoke(IPC.Extensions.InstallFromMarketplace, extensionId),
    /** invoke(): ExtensionImportSummary — bulk-import data-only extensions from local VS Code. */
    importFromVSCode: (): Promise<ExtensionImportSummary> =>
      ipcRenderer.invoke(IPC.Extensions.ImportFromVSCode),
    /** invoke(id): void */
    uninstall: (id: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Extensions.Uninstall, id),
    /** invoke(id, enabled): void */
    setEnabled: (id: string, enabled: boolean): Promise<void> =>
      ipcRenderer.invoke(IPC.Extensions.SetEnabled, id, enabled),
    /** invoke(query): OpenVsxResult[] — search Open VSX for themes/grammars/snippets. */
    searchMarketplace: (query: string): Promise<OpenVsxResult[]> =>
      ipcRenderer.invoke(IPC.Extensions.SearchMarketplace, query),
    /** invoke(): PreparedTheme[] — Monaco theme definitions for all enabled theme extensions. */
    getThemes: (): Promise<PreparedTheme[]> =>
      ipcRenderer.invoke(IPC.Extensions.GetThemes),
    /** Subscribe to extension list change broadcasts. Returns unsubscribe fn. */
    onChanged: (cb: (extensions: InstalledExtension[]) => void): (() => void) => {
      const handler = (
        _e: Electron.IpcRendererEvent,
        extensions: InstalledExtension[]
      ): void => cb(extensions);
      ipcRenderer.on(IPC.Extensions.Changed, handler);
      return () => ipcRenderer.off(IPC.Extensions.Changed, handler);
    },
  },

  /**
   * Hub-mode projects — CRUD for the flat Project store in
   * userData/projects.json. list/create/rename/delete are invoke;
   * onChanged subscribes to main → renderer broadcasts.
   */
  projects: {
    /** invoke(): Project[] */
    list: (): Promise<Project[]> =>
      ipcRenderer.invoke(IPC.Projects.List),
    /** invoke(name, workspaceRoot): Project */
    /**
     * invoke(name, root): Project | null — null when the root is a session
     * sandbox, which is where a chat with no project works and is not a
     * repository. The bridge said `Project` and the channel has answered null
     * since 2026-09-13.
     */
    create: (name: string, workspaceRoot: string | null): Promise<Project | null> =>
      ipcRenderer.invoke(IPC.Projects.Create, name, workspaceRoot),
    /** invoke(id, name): void */
    rename: (id: string, name: string): Promise<void> =>
      ipcRenderer.invoke(IPC.Projects.Rename, id, name),
    /** invoke(id): number — how many chats went with the project */
    delete: (id: string): Promise<number> =>
      ipcRenderer.invoke(IPC.Projects.Delete, id),
    /** Subscribe to project-list change broadcasts. Returns unsubscribe fn. */
    onChanged: (cb: (projects: Project[]) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, projects: Project[]): void =>
        cb(projects);
      ipcRenderer.on(IPC.Projects.Changed, handler);
      return () => ipcRenderer.off(IPC.Projects.Changed, handler);
    },
  },
} as const;

/* eslint-disable-next-line @typescript-eslint/no-unused-vars */
type _UnusedTypes = MemoryType;

contextBridge.exposeInMainWorld('api', api);

// OS locale, forwarded from the main process via additionalArguments. The
// renderer's i18n bootstrap reads this to auto-pick the UI language on first
// run — more reliable than navigator.language, which Electron doesn't always
// derive from the real OS setting.
const localeArg = process.argv.find((a) => a.startsWith('--vlm-locale='));
contextBridge.exposeInMainWorld('__vlmSystemLocale', localeArg ? localeArg.slice('--vlm-locale='.length) : '');

export type VellumCodeApi = typeof api;
