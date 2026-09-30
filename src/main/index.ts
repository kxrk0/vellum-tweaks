import { app, BrowserWindow, shell, ipcMain, session, dialog, clipboard, powerMonitor, Menu } from 'electron';
import { guardWatcher } from './core/watch-guard';
import { isWorkspaceTrusted, setWorkspaceTrusted } from './core/workspace-trust';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { getProvider } from './providers/registry';
import chokidar from 'chokidar';
import { electronApp, optimizer, is } from '@electron-toolkit/utils';
import { initLogger, logger } from './core/logger';
import { loadAppSettingsSync } from './settings/app-settings';
import { registerAppSettingsHandlers } from './ipc/app-settings';

// ── Dev userData isolation ────────────────────────────────────────────────────
// Dev and the installed app share the app name, so by default they share
// userData — and therefore the SAME single-instance lock. With the installed
// app running, `npm run dev` would silently defer-and-quit right after
// "DevTools listening" (and vice versa). A dev-suffixed profile gives dev its
// own lock, settings, and database. Must run before anything reads userData.
if (is.dev) {
  app.setPath('userData', path.join(app.getPath('appData'), 'vellum-code-dev'));
}
// An end-to-end run can bring its own profile, so driving the app never writes
// runners, keys or chats into the developer's. Honoured only beside
// VELLUM_E2E, which the suite sets and a normal launch never does.
if (process.env.VELLUM_E2E === '1' && process.env.VELLUM_E2E_USER_DATA) {
  app.setPath('userData', process.env.VELLUM_E2E_USER_DATA);
}

// ── Hardware acceleration toggle ─────────────────────────────────────────────
// Must run BEFORE app.whenReady() — Electron freezes the GPU policy at first
// app event. Defaults to ON; renderer Settings UI can flip it off, change
// takes effect on next launch.
const _appSettingsAtBoot = loadAppSettingsSync();
if (_appSettingsAtBoot.hardwareAcceleration === false) {
  app.disableHardwareAcceleration();
}
// Fixed CDP port for dev tooling — but NOT under e2e: Playwright launches
// with --remote-debugging-port=0 and this appendSwitch would override it to
// 9222, which the developer's own running instance already holds → bind
// fails → the driver never connects and the whole suite times out.
if (is.dev && process.env.VELLUM_E2E !== '1') {
  app.commandLine.appendSwitch('remote-debugging-port', '9222');
}
// NOTE: do NOT add GPU command-line switches here (enable-gpu-rasterization /
// enable-zero-copy / enable-accelerated-2d-canvas / ignore-gpu-blocklist).
// On this NVIDIA + Chromium combo they made the GPU process fall back to
// SOFTWARE compositing for the entire UI (measured via app.getGPUFeatureStatus
// — all features "disabled_software"). Default Electron with no switches uses
// full hardware acceleration. Leave the GPU policy to Chromium's defaults.
import { SecretStore } from './secrets';
import { WorkspaceService } from './workspace/service';
import { ToolOutputStore, MOUNT as TOOL_OUTPUT_MOUNT } from './tools/output-store';
import { DiffApprovalQueue } from './diff/queue';
import { TerminalManager } from './terminal/manager';
import { ClaudeMdLoader } from './agent/claudemd-loader';
import { RulesLoader } from './rules/loader';
import { registerWindowHandlers } from './ipc/window';
import { registerWorkspaceHandlers, loadAttachedRoots } from './ipc/workspace';
import { registerSettingsImportHandlers } from './ipc/settings-import';
import { registerSecretsHandlers } from './ipc/secrets';
import { registerChatHandlers, getChatDispatcher, setSkillLoader } from './ipc/chat';
import { registerDiffHandlers } from './ipc/diff';
import { registerModelsHandlers } from './ipc/models';
import { registerEditorHandlers } from './ipc/editor';
import { registerTerminalHandlers } from './ipc/terminal';
import { registerPreviewHandlers } from './ipc/preview';
import { registerSnippetApplyHandlers } from './ipc/snippet-apply';
import { registerClaudeMdHandlers } from './ipc/claudemd';
import { registerRulesHandlers } from './ipc/rules';
import { MemoryStore } from './memory/store';
import { registerMemoryHandlers } from './ipc/memory';
import { HookManager } from './hooks/manager';
import { announceCwdChanges } from './hooks/cwd-hook';
import { setConfigHooks } from './settings/config-change';
import { registerHooksHandlers } from './ipc/hooks';
import { GitService } from './git/service';
import { GitStatusPoller } from './git/status-poller';
import { registerGitHandlers } from './ipc/git';
import { registerGitConnectionHandlers } from './ipc/git-connection';
import { GitConnectionService, GITHUB_TOKEN_KEY, setActiveGitConnection } from './git/connection';
import { GithubService } from './gh/github';
import { LspHost } from './lsp/lsp-host';
import { registerLspHandlers } from './ipc/lsp';
import { getDb, closeDb } from './persistence/db';
import { ChatPersistence } from './persistence/chat-store';
import { SnippetStore } from './snippets/store';
import { registerSnippetHandlers } from './ipc/snippets';
import { Chunker } from './index/chunker';
import { VectorStore } from './index/vector-store';
import { IndexingPipeline } from './index/pipeline';
import { startAutoIndex } from './index/auto-index';
import { WorkspaceSettingsLoader } from './settings/workspace-settings';
import { buildCodeSearch } from './index/code-search';
import { registerIndexHandlers, initIndexEmbedder } from './ipc/index';
import { MCPManager } from './mcp/manager';
import { registerMcpHandlers } from './ipc/mcp';
import { SubagentManager } from './agent/subagent-manager';
import { registerSubagentHandlers } from './ipc/subagents';
import { taskSummary, type BackgroundManager } from './background/manager';
import { SentinelStore } from './sentinel/store';
import { RepoSentinel } from './sentinel/sentinel';
import { gatherSignals, gitSignalSources } from './sentinel/signals';
import { changedFilesOf } from './sentinel/proposals';
import { proposalDispatch } from './sentinel/dispatch';
import { registerSentinelHandlers } from './ipc/sentinel';
import { RUNNER_DISPATCH_TIMEOUT_MS, runnerCall, type RunnerTarget } from './ipc/remote-client';
import { notifyUser } from './core/notify';
import { registerBackgroundHandlers } from './ipc/background';
import { registerAutomationHandlers } from './ipc/automations';
import { AutomationStore } from './automations/store';
import { AutomationScheduler } from './automations/scheduler';
import { automationBrief, prAutomationBrief } from './automations/schedule';
import { ghPullRequestWatch } from './automations/pr-watch';
import { ghIssueWatch } from './automations/issue-watch';
import { TaskPlanRunner, TaskPlanStore } from './background/task-plans';
import { registerTaskPlanHandlers } from './ipc/task-plans';
import { LessonHarvester } from './brain/lesson-harvester';
import { oneShotCompletion } from './agent/one-shot';

/** A few sentences of JSON; a lesson pass is small and must not hang a landing. */
const LESSONS_MAX_TOKENS = 1_200;
const LESSONS_TIMEOUT_MS = 90_000;
import { buildCiFixPrompt, buildPrAutoReviewPrompt, buildPrFixPrompt, buildPrMentionPrompt } from '@shared/pr-review-brief';
import { gitHeadOf } from './automations/git-head';
import { registerRemoteHandlers } from './ipc/remote';
import { registerSuggestionsHandlers } from './ipc/suggestions';
import { loadEnvManifest } from './env-manifest/loader';
import { DNAScanner } from './dna/scanner';
import { registerDnaHandlers } from './ipc/dna';
import { registerBrainHandlers, registerLessonHandlers } from './ipc/brain';
import { BrainStore } from './brain/brain-store';
import { brainChurn } from './brain/workspace-facts';
import { chatsRunning, getActiveSelection } from './ipc/chat';
import { familyForModel } from './providers/model-profile';
import { makeActiveModelCall } from './brain/model-call';
import { SkillLoader } from './skills/loader';
import { SkillExecutor } from './skills/executor';
import { registerSkillHandlers } from './ipc/skills';
import { registerAgentsHandlers } from './ipc/agents';
import { SnapshotStore } from './snapshots/store';
import { registerSnapshotHandlers } from './ipc/snapshots';
import { invalidateAllFileState } from './agent/file-state-tracker';
import { DependencyGraphParser } from './dependency-graph/parser';
import { DependencyGraphStore } from './dependency-graph/store';
import { registerGraphHandlers } from './ipc/graph';
import { VerificationRunner } from './verify/runner';
import { registerVerifyHandlers } from './ipc/verify';
import { registerAuditHandlers } from './ipc/audit';
import { ArchitectureLoader } from './architecture/loader';
import { ArchitectureValidator } from './architecture/validator';
import { registerArchitectureHandlers } from './ipc/architecture';
import { GhService } from './gh/service';
import { registerPrHandlers } from './ipc/pr';
import { recipeStore } from './recipes/store';
import { registerRecipeHandlers } from './ipc/recipes';
import { RailBrowserBridge } from './browser/rail-browser';
import { AutoUpdaterService } from './updater/auto-updater';
import { registerUpdaterHandlers } from './ipc/updater';
import { DeepLinkRouter, registerVellumProtocol } from './protocol/deep-links';
import { LicenseManager } from './license/license-manager';
import { registerLicenseHandlers } from './ipc/license';
import { registerAccountHandlers } from './ipc/account';
import { AccountService } from './account/account-service';
import { CrashReporter, installMainProcessHandlers } from './crash/crash-reporter';
import { registerCrashHandlers } from './ipc/crash';
import { IPC } from '../shared/ipc-channels';
import { PermissionEngine } from './permissions/permission-engine';
import { registerPermissionHandlers } from './ipc/permissions';
import { PermissionRulesStore } from './permissions/rules-store';
import { registerPermissionRulesHandlers } from './ipc/permission-rules';
import { PrivacyManager } from './privacy/privacy-manager';
import { installEgressGate } from './privacy/egress-gate';
import { registerPrivacyHandlers } from './ipc/privacy';
import { LLMAuditLog } from './privacy/llm-audit-log';
import { ToolMetricsStore } from './telemetry/tool-metrics';
import { registerLLMAuditHandlers } from './ipc/llm-audit';
import { registerModelReportHandlers } from './ipc/model-report';
import { PluginHost } from './plugins/plugin-host';
import { setPluginTools } from './tools/registry';
import { buildPluginTool } from './tools/plugin-tool-builder';
import { registerPluginHandlers } from './ipc/plugins';
import { PluginInstaller } from './plugins/installer';
import { registerMarketplaceHandlers } from './ipc/marketplace';
import { SpendManager } from './spend/spend-manager';
import { ApiServer } from './api-server/server';
import { buildHttpToolRunner } from './api-server/tool-runner';
import { registerApiServerHandlers } from './ipc/api-server';
import { registerSpendHandlers } from './ipc/spend';
import { OrgPolicyLoader } from './org/policy-loader';
import { registerOrgPolicyHandlers } from './ipc/org-policy';
import { PulseAggregator } from './pulse/aggregator';
import { registerPulseHandlers } from './ipc/pulse';
import { registerTerminalAIHandlers } from './ipc/terminal-ai';
import { ToolApprovalQueue } from './permissions/tool-approval-queue';
import { registerToolApprovalHandlers } from './ipc/tool-approval';
import { VsixLoader } from './extensions/vsix-loader';
import { registerExtensionHandlers } from './ipc/extensions';
import { DiscordPresence, VELLUM_DISCORD_CLIENT_ID } from './integrations/discord-presence';
import { onAgentActivity } from './core/agent-activity';
import { registerProjectHandlers, isRegisteredProjectPath, pruneScratchProjects } from './ipc/projects';
import { registerScreenshotHandlers } from './ipc/screenshot';

// Crash reporter — instantiated before app.whenReady so uncaught exceptions
// during module initialisation are captured.
const crashReporter = new CrashReporter();
installMainProcessHandlers(crashReporter);

// Deep-link router — must be created before requestSingleInstanceLock so the
// second-instance handler can forward protocol URLs to the first instance.
const deepLinkRouter = new DeepLinkRouter();
registerVellumProtocol(deepLinkRouter);

let mainWindow: BrowserWindow | null = null;
let terminalManager: TerminalManager | null = null;
let gitStatusPoller: GitStatusPoller | null = null;
let subagentManagerInstance: SubagentManager | null = null;
let backgroundManagerInstance: BackgroundManager | null = null;
let automationScheduler: AutomationScheduler | null = null;
let repoSentinel: RepoSentinel | null = null;
/** How to reach a named runner — set once the remote handlers are registered. */
let remoteTargetOf: ((name: unknown) => Promise<RunnerTarget>) | null = null;

/**
 * Returns the live BrowserWindow, throwing if it is null or already destroyed.
 * Every call site inside the whenReady bootstrap is after createWindow(), so
 * null here is a bootstrap-order bug, not a runtime race — fail loudly.
 */
function getWindow(): BrowserWindow {
  if (!mainWindow || mainWindow.isDestroyed()) {
    throw new Error('[main] mainWindow is null or destroyed — bootstrap order bug');
  }
  return mainWindow;
}

/**
 * Sends an IPC channel+payload to the renderer. Silently degrades if the
 * window is gone (background timers, broadcast callbacks firing after close).
 */
function sendToWindow(ch: string, p?: unknown): void {
  try {
    getWindow().webContents.send(ch, p);
  } catch {
    // window closed or destroyed — discard the broadcast
  }
}

const lsp = new LspHost();

// Singletons — live for the app lifetime.
const store = new SecretStore();
const workspace = new WorkspaceService();
// Overflowed tool output lands here and stays readable through the narrow
// `//tool-output/<file>` mount, so a trimmed result is recoverable.
const toolOutputStore = ToolOutputStore.default();
workspace.setManagedReadDir(TOOL_OUTPUT_MOUNT, toolOutputStore.directory);
const privacyManager = new PrivacyManager();
const llmAuditLog = new LLMAuditLog();
  const toolMetrics = new ToolMetricsStore(path.join(app.getPath('userData'), 'tool-metrics.json'));
const spendManager = new SpendManager(llmAuditLog);
const permissionEngine = new PermissionEngine();
const permissionRulesStore = new PermissionRulesStore();
const gitService = new GitService();
const ghService = new GhService();
/** The fallback credential GitHub work runs under: gh's own keyring wins
 *  wherever it answers, and this is what is exported when it does not. */
const githubToken = async (): Promise<string | null> => store.getKey(GITHUB_TOKEN_KEY);
const gitConnection = new GitConnectionService({
  root: () => workspace.getRoot(),
  token: githubToken
});
const githubService = new GithubService({ env: () => gitConnection.githubEnv() });
// The agent's prompt builder reads the cached snapshot through the module
// accessor rather than a seventh positional dependency.
setActiveGitConnection(gitConnection);
const railBrowser = new RailBrowserBridge(() => getWindow());
const dnaScanner = new DNAScanner(workspace, gitService);
const snippetStore = new SnippetStore();
const chunker = new Chunker();
const discordPresence = new DiscordPresence();

/** Schemes the renderer is allowed to hand to the OS via `openExternal`. */
const EXTERNAL_URL_SCHEMES = new Set(['https:', 'http:', 'mailto:']);

/**
 * Lock down a WebContents so a renderer compromise (XSS via rendered
 * markdown, an extension, a webview) can't escalate:
 *  - top-level navigation stays on the app's own document,
 *  - `window.open` only reaches the OS for vetted external schemes,
 *  - any `<webview>` guest is force-stripped of Node/preload and popups.
 * The app's preload exposes powerful IPC (terminal, fs), so keeping hostile
 * content from ever running in a context that holds `window.api` is the
 * load-bearing control.
 */
function hardenWebContents(contents: Electron.WebContents): void {
  const isAppUrl = (url: string): boolean => {
    if (url.startsWith('file://')) return true;
    const dev = process.env['ELECTRON_RENDERER_URL'];
    return !!dev && url.startsWith(dev);
  };

  contents.setWindowOpenHandler(({ url }) => {
    try {
      if (EXTERNAL_URL_SCHEMES.has(new URL(url).protocol)) {
        void shell.openExternal(url);
      }
    } catch {
      /* malformed URL — deny silently */
    }
    return { action: 'deny' };
  });

  const blockOffAppNav = (event: Electron.Event, url: string): void => {
    if (!isAppUrl(url)) {
      event.preventDefault();
      logger.warn(`[security] blocked navigation to ${url}`);
    }
  };
  contents.on('will-navigate', blockOffAppNav);
  contents.on('will-redirect', blockOffAppNav);

  contents.on('will-attach-webview', (_event, webPreferences, params) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    delete params.allowpopups;
  });
}

/**
 * Content-Security-Policy for the app renderer. Applied in production only —
 * the Vite dev server needs inline/eval for HMR. Agent-browsed remote pages
 * run in the separate `agent-browser` partition, so this default-session
 * policy never touches them. `connect-src 'self'` is safe because provider
 * API calls happen in the main process, not the renderer.
 */
function installRendererCsp(): void {
  if (is.dev) return;
  const csp =
    "default-src 'self'; " +
    "script-src 'self'; " +
    "style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: blob:; " +
    "font-src 'self' data:; " +
    "connect-src 'self'; " +
    "media-src 'self' blob:; " +
    "object-src 'none'; " +
    "frame-src 'none'; " +
    "base-uri 'none'; " +
    "form-action 'none'";
  session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
    cb({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [csp],
      },
    });
  });
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    // The comment here used to describe a 3-column IDE — file tree, editor,
    // chat — and sized the window for it. That layout is gone; the window is a
    // sidebar, a chat column and a 40px rail. At 1480 it opened nearly edge to
    // edge on a 1488-wide display and the content read as marooned in it (user
    // screenshot 2026-09-12). 1320×860 still clears minWidth with room and puts
    // the first-run column at two thirds of the frame instead of a third.
    //
    // Nothing persists window bounds, so this is what every launch gets.
    width: 1320,
    height: 860,
    minWidth: 1080,
    minHeight: 680,
    center: true,
    show: false,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#101010',
    autoHideMenuBar: true,
    icon: is.dev
      ? path.join(__dirname, '../../build/icon.png')
      : path.join(process.resourcesPath, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: true,
      additionalArguments: [`--vlm-locale=${app.getLocale()}`]
    }
  });

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show();
  });

  // A frozen renderer looks exactly like a dead one — the window paints
  // nothing and takes no input. Recorded, not reloaded: a reload would throw
  // away an unsent draft and a running turn's on-screen history, and the
  // common cause is a long synchronous task that finishes on its own. The
  // record is what turns "it went grey" into something with a timestamp.
  mainWindow.webContents.on('unresponsive', () => {
    logger.warn('[window] renderer stopped responding');
    void crashReporter.record({
      source: 'renderer',
      type: 'gpu-process',
      message: 'renderer unresponsive',
    });
  });
  mainWindow.webContents.on('responsive', () => {
    logger.info('[window] renderer responding again');
  });

  // Production logs show ready-to-show NEVER fires on this frameless
  // show:false window (13/13 boots hit the 4s insurance) — every launch sat
  // on a 4-second blank. did-finish-load is reliable and lands right next to
  // first paint; backgroundColor keeps the brief pre-paint window dark
  // instead of flashing white. show() is idempotent if ready-to-show does
  // fire on some machine.
  mainWindow.webContents.once('did-finish-load', () => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      mainWindow.show();
    }
  });

  // Insurance: neither event is guaranteed (a wedged GPU process or a
  // renderer that stalls before load leaves the app running headless —
  // Task-Manager processes, no window, and the single-instance lock then
  // eats every relaunch). Show the window after a grace period no matter
  // what, so the user at worst sees a briefly blank surface instead of
  // nothing.
  const showInsurance = setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      logger.warn('[boot] neither ready-to-show nor did-finish-load fired within 4s — forcing window.show()');
      mainWindow.show();
    }
  }, 4000);
  mainWindow.on('closed', () => clearTimeout(showInsurance));

  hardenWebContents(mainWindow.webContents);

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL']);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  if (is.dev) {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }

  // Devtools, put back by hand.
  //
  // The native menu is gone (see Menu.setApplicationMenu) and it was what
  // carried F12 and Ctrl+Shift+I. Losing the duplicate paste was worth it;
  // losing the only way to inspect a packaged build was not. Registered on
  // the window rather than globally, so it cannot fire while another app has
  // focus.
  mainWindow.webContents.on('before-input-event', (_event, input) => {
    if (input.type !== 'keyDown') return;
    const devtools =
      input.key === 'F12' ||
      (input.control && input.shift && (input.key === 'I' || input.key === 'i'));
    if (devtools) mainWindow?.webContents.toggleDevTools();
  });
}

// E2E runs launch their own throwaway instance while the developer's app may
// be open — the single-instance lock would make the test instance defer to
// the running app and exit, timing the suite out. The env flag is set only
// by e2e/app.spec.ts launches; packaged/dev behaviour is unchanged.
const gotLock = process.env.VELLUM_E2E === '1' || app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    // Windows / Linux: forward protocol URL to the running instance.
    const urlArg = argv.find((a) => a.startsWith('vellum://'));
    if (urlArg) {
      deepLinkRouter.receiveRawUrl(urlArg);
    } else if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      if (!mainWindow.isVisible()) mainWindow.show();
      mainWindow.focus();
    } else {
      // A windowless first instance (renderer wedged before ready-to-show,
      // window closed on mac-style lifecycles) must not eat every relaunch
      // click with zero feedback — recover by opening a fresh window.
      createWindow();
    }
  });

  app.whenReady().then(async () => {
    // No native menu. The window is frameless and draws its own menu bar in
    // the renderer, and `autoHideMenuBar` only HIDES Electron's default one —
    // its accelerators stay live underneath. Ctrl+V then fired twice: once as
    // the browser's own paste on the focused element, once as the menu's Paste
    // role calling webContents.paste(). Pasting into the terminal sent the text
    // to the shell twice (user report 2026-09-13: one paste, two copies of the
    // line). The same went for Ctrl+R reloading the app mid-session.
    Menu.setApplicationMenu(null);
    initLogger();
    // One boot line with version + runtime — production-log triage was
    // blind to WHICH build produced a given stretch of log.
    logger.info(`[boot] vellum-code v${app.getVersion()} · electron ${process.versions.electron} · node ${process.versions.node}`);
    electronApp.setAppUserModelId('com.vellum.code');

    app.on('browser-window-created', (_event, window) => {
      optimizer.watchWindowShortcuts(window);
    });

    // Org policy — loaded before everything so permission/privacy managers
    // can have their forced fields applied at first use.
    const orgPolicyLoader = new OrgPolicyLoader();
    await orgPolicyLoader.load();

    // Privacy — must be loaded before egress gate and IPC handlers.
    await privacyManager.load();
    installEgressGate(privacyManager);

    registerAppSettingsHandlers();

    // Auto-restore the last opened workspace so chat history, file tree, and
    // git/lsp pollers all initialise against the user's previous folder.
    // Falls through silently if the path is gone (renamed, drive unmounted).
    if (_appSettingsAtBoot.lastWorkspace) {
      try {
        const fsSync = await import('node:fs');
        // Only a folder the user added as a repository comes back as the
        // root. The last root could also be a folder opened once through the
        // switcher or a session sandbox — restoring those made a chat with
        // no project answer "we are in the project root" about a folder the
        // sidebar never showed (user screenshot 2026-09-02).
        if (
          fsSync.existsSync(_appSettingsAtBoot.lastWorkspace) &&
          isRegisteredProjectPath(_appSettingsAtBoot.lastWorkspace)
        ) {
          workspace.setRoot(_appSettingsAtBoot.lastWorkspace);
          logger.info(`Auto-restored workspace: ${_appSettingsAtBoot.lastWorkspace}`);
        }
      } catch (err) {
        logger.warn('Auto-restore workspace failed:', err);
      }
    }

    registerWindowHandlers();
    registerWorkspaceHandlers(workspace);
    registerSettingsImportHandlers(workspace);
    registerEditorHandlers(workspace);
    registerSecretsHandlers(store);
    registerModelsHandlers(store);
    registerCrashHandlers(crashReporter);
    registerLLMAuditHandlers(llmAuditLog);
    registerModelReportHandlers(toolMetrics);

    // Org policy IPC — registered early so the renderer can query on mount.
    registerOrgPolicyHandlers(orgPolicyLoader, (ch, p) => sendToWindow(ch, p));

    // License manager — loads persisted token, registers IPC handlers.
    const licenseManager = new LicenseManager();
    await licenseManager.load();

    installRendererCsp();
    createWindow();

    // Wire the deep-link router to the main window.
    registerLicenseHandlers(licenseManager, () => mainWindow);
    const accountService = new AccountService(licenseManager);
    // The stored profile is read before the renderer can ask for it, so the
    // settings rail draws the signed-in name on first paint rather than
    // flashing a guest row.
    void accountService.load().then(() => {
      // Licenses are cut for thirty days; without a renewal every install
      // would go quiet a month after it signed in.
      accountService.startRenewal();
    });
    registerAccountHandlers(accountService, () => mainWindow);
    deepLinkRouter.setWindow(getWindow());
    deepLinkRouter.setHandler((link) => {
      // A vellum:// link is untrusted external input. `workspace.open` silently
      // repoints the active workspace (changing what the agent reads/writes and
      // which project config loads) — confirm before honouring it. Other link
      // kinds (chat.share, license.activate) have no such side effect.
      if (link.kind === 'workspace.open') {
        const response = dialog.showMessageBoxSync(getWindow(), {
          type: 'question',
          buttons: ['Cancel', 'Open workspace'],
          defaultId: 0,
          cancelId: 0,
          title: 'Open workspace from link',
          message: 'A link is asking Vellum to open a workspace folder.',
          detail: `Path: ${link.path}\n\nOnly continue if you trust this link.`,
        });
        if (response !== 1) return;
      }
      sendToWindow(IPC.Protocol.DeepLink, link);
    });

    // Wire the crash reporter to the window so renderer-side crashes are broadcast.
    crashReporter.setWindow(() => mainWindow);

    // Privacy IPC — mainWindow is now available for Changed broadcasts.
    registerPrivacyHandlers(privacyManager, () => mainWindow);
    privacyManager.setWorkspaceRoot(workspace.getRoot());
    {
      const bootRoot = workspace.getRoot();
      if (bootRoot) {
        void loadEnvManifest(bootRoot).then((m) => privacyManager.setManifestHosts(m.allowedHosts));
        void loadAttachedRoots(workspace);
      }
    }

    // Apply org policy to permission and privacy managers now that both are loaded.
    permissionEngine.applyOrgPolicy(orgPolicyLoader.get().policy);
    privacyManager.applyOrgPolicy(orgPolicyLoader.get().policy);

    // Re-apply whenever policy reloads (e.g. admin hot-drops a new file).
    orgPolicyLoader.onChange(() => {
      const p = orgPolicyLoader.get().policy;
      permissionEngine.applyOrgPolicy(p);
      privacyManager.applyOrgPolicy(p);
    });

    // Queue, terminal manager, and chat handlers all need mainWindow non-null.
    // createWindow() has already run at this point — getWindow() is safe here.
    const diffQueue = new DiffApprovalQueue(getWindow());
    diffQueue.setPermissionEngine(permissionEngine);
    // Chat code-block "Apply" — rides the same approval queue as agent writes.
    registerSnippetApplyHandlers(workspace, diffQueue);
    // registerDiffHandlers is called after registerChatHandlers so we can
    // pass the FileStateWatcher for the external-change guard.

    // Tool-approval queue — gates non-edit tool calls in 'ask' / 'accept-edits' modes.
    const toolApprovalQueue = new ToolApprovalQueue(getWindow());
    toolApprovalQueue.setPermissionEngine(permissionEngine);
    registerToolApprovalHandlers(toolApprovalQueue);

    registerPermissionHandlers(permissionEngine, () => mainWindow);

    // Permission rules — fine-grained allow/deny overrides that layer on top of the mode gate.
    await permissionRulesStore.loadGlobal();
    const initialWorkspaceRoot = workspace.getRoot();
    if (initialWorkspaceRoot) {
      await permissionRulesStore.loadWorkspace(initialWorkspaceRoot);
    }
    permissionEngine.setRulesStore(permissionRulesStore);
    registerPermissionRulesHandlers(permissionRulesStore, () => mainWindow);

    terminalManager = new TerminalManager(getWindow());
    // Sessions with no explicit cwd start in the bound project — "Run again"
    // on a command card used to execute in the home directory instead.
    terminalManager.setWorkspaceRootProvider(() => workspace.getRoot());
    registerTerminalHandlers(terminalManager);
    registerPreviewHandlers(terminalManager);

    // Portable Git auto-installer (Windows only). Fire-and-forget on
    // first launch when no system Git Bash is found; agent commands
    // upgrade from PowerShell to bash transparently once it lands.
    const { ensurePortableGit, registerPortableGitHandlers } = await import('./setup/portable-git');
    registerPortableGitHandlers(() => mainWindow);
    void ensurePortableGit().catch(() => undefined);

    // CLAUDE.md cascade loader — watches global + workspace files and
    // re-injects into every agent system prompt on change.
    const claudeMdLoader = new ClaudeMdLoader(getWindow());
    registerClaudeMdHandlers(claudeMdLoader);
    // The first read of the cascade waits for the hook manager below:
    // `watch()` loads, and a load is what announces InstructionsLoaded.
    // Everything between here and there reads no CLAUDE.md.

    // Path-scoped rules engine — watches .vellum/rules/*.md.
    const rulesLoader = new RulesLoader(getWindow());
    rulesLoader.setWorkspace(workspace.getRoot());
    registerRulesHandlers(rulesLoader);

    // Memory store — per-workspace, keyed by a hash of the workspace root.
    const memoryStore = new MemoryStore(getWindow());
    memoryStore.setWorkspace(workspace.getRoot());
    registerMemoryHandlers(memoryStore, getWindow());

    // Hook manager — event-driven automation engine. Persists to hooks.json in userData.
    const hookManager = new HookManager(getWindow());
    await hookManager.load();
    hookManager.setWorkspace(workspace.getRoot());
    registerHooksHandlers(hookManager);
    // CwdChanged. Subscribed rather than added to the setRoot override
    // below: the override patches setRoot and not clearRoot, and it
    // re-binds unconditionally where the service emits only on a real
    // move. See hooks/cwd-hook.ts.
    announceCwdChanges(workspace, hookManager);
    // InstructionsLoaded. The loader fires it from `load()`, the one
    // place the cascade is scanned, so this is the whole of the wiring.
    // ConfigChange. `saveAppSettings` is a free function with nine call
    // sites, so the manager is registered once rather than threaded.
    setConfigHooks(hookManager);
    claudeMdLoader.setHooks(hookManager);
    claudeMdLoader.watch(workspace.getRoot());

    // Git status poller — broadcasts workspace diff state to the file tree.
    gitStatusPoller = new GitStatusPoller(getWindow(), gitService);
    gitStatusPoller.setWorkspace(workspace.getRoot());
    gitStatusPoller.start(5000);
    // registerGitHandlers is called after registerChatHandlers so we can pass
    // the resolveFastModel closure from chatResult (needed for commit-message
    // generation). The poller and gitService are captured here and forwarded.

    // LSP IPC handlers — registered unconditionally; they degrade gracefully
    // if tsserver hasn't started yet (e.g. no workspace open on boot).
    registerLspHandlers(lsp);

    // Push missing-server hints to the renderer as one-shot banners.
    lsp.onMissingServer((hint) => {
      sendToWindow(IPC.Lsp.MissingServer, hint);
    });

    // LSP failures repeat identically on every start/restart in a workspace
    // without typescript (37 copies of "tsserver not found" in one production
    // log) — log each distinct reason once per workspace, then go quiet.
    const lspWarnSeen = new Set<string>();
    const warnLspOnce = (label: string, err: unknown): void => {
      const key = `${workspace.getRoot() ?? ''}|${err instanceof Error ? err.message : String(err)}`;
      if (lspWarnSeen.has(key)) return;
      lspWarnSeen.add(key);
      logger.warn(`${label}:`, err);
    };

    // `rebind` cannot reject — a folder with no TypeScript must not fail the
    // switch — so this is the only place a failed start is heard about. The
    // `.catch(warnLspOnce)` these call sites used to carry is what it replaces.
    lsp.onRebindError((stage, err) => warnLspOnce(`LSP ${stage} failed`, err));

    // Start LSP against the initial workspace root (if one is already set).
    // Through `rebind` and not `start`, so the boot and the first folder
    // switch share one serialised channel and cannot race into two servers.
    const initialRoot = workspace.getRoot();
    if (initialRoot) {
      void lsp.rebind(initialRoot);
    }

    // Watch package.json changes — dependency installs can affect tsserver resolution.
    let pkgWatcher: ReturnType<typeof chokidar.watch> | null = null;
    function watchPackageJson(root: string): void {
      pkgWatcher?.close().catch(() => undefined);
      pkgWatcher = guardWatcher(
        chokidar.watch(path.join(root, 'package.json'), { ignoreInitial: true }),
        'package.json'
      );
      pkgWatcher.on('change', () => {
        void lsp.restart();
      });
    }
    if (initialRoot) watchPackageJson(initialRoot);

    /** One frame at 60 Hz, times three: past it the switch is visibly held up by this thread. */
    const SET_ROOT_BUDGET_MS = 50;
    // Re-watch whenever the user opens a different folder.
    const _origSetRoot = workspace.setRoot.bind(workspace);
    workspace.setRoot = (requested: string): boolean => {
      const started = performance.now();
      // A chat whose folder was deleted still asks for it. The service refuses
      // it and keeps the previous root, and nothing below may follow the
      // refused path: it spawned tsserver in a folder that is not there
      // (ENOENT, main.log ×3) and pointed rules, memory, hooks, git, the index
      // and MCP at it while the agent kept working in the old one.
      if (!_origSetRoot(requested)) return false;
      // The spelling every subsystem shares is the one the service settled on.
      const absolutePath = workspace.getRoot() ?? requested;
      claudeMdLoader.watch(absolutePath);
      rulesLoader.setWorkspace(absolutePath);
      permissionRulesStore.loadWorkspace(absolutePath).catch(() => undefined);
      memoryStore.setWorkspace(absolutePath);
      hookManager.setWorkspace(absolutePath);
      gitStatusPoller?.setWorkspace(absolutePath);
      snippetStore.setWorkspace(absolutePath);
      privacyManager.setWorkspaceRoot(absolutePath);
      // Env manifest — refresh the egress allowlist from .vellum/env.yaml.
      void loadEnvManifest(absolutePath).then((m) => privacyManager.setManifestHosts(m.allowedHosts));
      // Multi-root — reload this workspace's attached read-only folders.
      void loadAttachedRoots(workspace);
      // The new path, like every other line in this override. `restart()`
      // comes back on the root the host was ALREADY on — and `initialRoot`
      // is null whenever the last workspace was a sandbox, unregistered or
      // gone, so opening a folder from the welcome screen restarted onto
      // NOTHING and no tsserver ran for the whole session: no outline on any
      // cut read, no pre-flight on any edit, both silently.
      void lsp.rebind(absolutePath);
      watchPackageJson(absolutePath);
      // Index pipeline: switch workspace and kick off a fresh reindex.
      // vecStore / indexPipeline are not yet in scope here; they're hoisted via
      // closure — the assignment below captures the local variables defined
      // later in this function. We use a late-binding helper instead.
      const beforeChain = performance.now();
      onWorkspaceChanged(absolutePath);
      const chainMs = performance.now() - beforeChain;
      // Everything above is synchronous on the main thread, and opening a
      // session waits on it. Past the budget it says so, split in its two
      // halves, so a slow switch can be pinned on this override or on the chain.
      const heldMs = performance.now() - started;
      if (heldMs > SET_ROOT_BUDGET_MS)
        logger.warn(`[workspace] setRoot held the main thread ${Math.round(heldMs)} ms (chain ${Math.round(chainMs)} ms) for ${absolutePath}`);
      // Tell the renderer. The agent can adopt the default working folder on
      // its own (first write with no project open), and without this the UI
      // would keep showing "Choose a project" while the work happened in a
      // folder it had never heard of.
      const win = getWindow();
      // Flag the scratch folder: the renderer binds it as the working root
      // (the agent has to write somewhere) but must NOT file it under the
      // user's repositories — those are folders they chose.
      const isScratch = workspace.isScratchPath(absolutePath);
      if (win && !win.isDestroyed())
        win.webContents.send(IPC.Workspace.RootChanged, absolutePath, isScratch);
      return true;
    };

    // Closure-safe callback used by workspace.setRoot override above.
    // Filled in after vecStore and indexPipeline are created.
    let onWorkspaceChanged = (_root: string): void => { /* noop until pipeline is ready */ };

    // Semantic index — embedding pipeline backed by SQLite vector store.
    // Must be created before registerChatHandlers so the tools have references.
    const vecStore = new VectorStore(getDb());
    const indexPipeline = new IndexingPipeline(chunker, vecStore, workspace, getWindow());
    // The index follows the agent's own edits, so `search_code` answers from
    // the file as it is now, not as it was at the last full walk.
    workspace.onFileWritten((absPath) => indexPipeline.noteWritten(absPath));
    vecStore.setWorkspace(workspace.getRoot());
    registerIndexHandlers(indexPipeline, vecStore, store);
    await initIndexEmbedder(indexPipeline, store);

    // Both AUTOMATIC starts go through `startAutoIndex`, which is where
    // `.vellum/settings.json`'s `disableIndexing` is read. The reindex the
    // user asks for (the Index panel's button, an embedder change) is not
    // gated — see that module. Its own loader, because the cache is per path
    // and this path only ever reads one key.
    const autoIndexSettings = new WorkspaceSettingsLoader();
    const autoIndex = (root: string): void => {
      void startAutoIndex(
        {
          loadSettings: (r) => autoIndexSettings.load(r),
          reindex: () => void indexPipeline.runFullReindex({ automatic: true }),
          log: (m) => console.warn(m)
        },
        root
      );
    };

    // Wire up the workspace-change callback now that the pipeline exists.
    onWorkspaceChanged = (root: string): void => {
      vecStore.setWorkspace(root);
      indexPipeline.cancel();
      autoIndexSettings.invalidate(root);
      autoIndex(root);
    };

    // Kick off initial index if a workspace is already open.
    const openRoot = workspace.getRoot();
    if (openRoot) {
      autoIndex(openRoot);
    }

    // MCP manager — connects to external MCP servers and vends their tools
    // to the agent. Config is loaded from .vellum/mcp.json (workspace) or
    // userData/mcp.json (global). Failures are per-server and non-fatal.
    //
    // TRUST GATE: a project-local .vellum/mcp.json spawns arbitrary commands.
    // Auto-starting it on folder-open (or via a vellum:// deep link) is RCE, so
    // for an UNTRUSTED workspace we load the config (the UI can show it) but do
    // NOT start the servers until the user confirms. Global (userData) config
    // has no workspace root and is always trusted.
    const mcpManager = new MCPManager(getWindow());
    // The execute-side half of the gate below: the dialog is the consent
    // surface, and this holds for every other way into start() — Reconnect,
    // the Power toggle, a saved server.
    mcpManager.setTrustCheck(isWorkspaceTrusted);
    const startMcpForRoot = async (root: string | null): Promise<void> => {
      await mcpManager.loadConfig(root);
      if (isWorkspaceTrusted(root)) {
        void mcpManager.startAll();
        return;
      }
      const enabled = mcpManager.countEnabledServers();
      if (enabled === 0) return;
      const { response } = await dialog.showMessageBox(getWindow(), {
        type: 'warning',
        buttons: ['Cancel', 'Trust & Enable'],
        defaultId: 0,
        cancelId: 0,
        title: 'Untrusted project',
        message: `This project defines ${enabled} MCP server${enabled > 1 ? 's' : ''} that run local commands.`,
        detail:
          `Only enable them if you trust ${root}. Malicious projects can use this to run code on your machine.`,
        checkboxLabel: 'Remember my choice for this project',
        checkboxChecked: true,
      });
      if (response === 1) {
        if (root) setWorkspaceTrusted(root, true);
        void mcpManager.startAll();
      }
    };
    await startMcpForRoot(workspace.getRoot());
    registerMcpHandlers(mcpManager);

    // Reload MCP config whenever the workspace changes (same trust gate).
    const _prevOnWorkspaceChanged = onWorkspaceChanged;
    onWorkspaceChanged = (root: string): void => {
      _prevOnWorkspaceChanged(root);
      void startMcpForRoot(root);
    };

    // Chat persistence — SQLite database initialised once, closed on app exit.
    const chatPersistence = new ChatPersistence(getDb());
    spendManager.setChatPersistence(chatPersistence);

    // Local HTTP API server — Phase B "vellum serve". JSON endpoints on
    // 127.0.0.1, started on demand via /serve slash. v1.1: POST chat/send
    // routed through the live chat dispatcher (registered later in boot).
    // v1.2: spend series + plugins + recipes read endpoints + POST
    // /v1/recipes/:id/run trigger.
    const apiServer = new ApiServer({
      chatPersistence,
      workspace,
      git: gitService,
      spend: spendManager,
      chatDispatcher: () => getChatDispatcher(),
      pluginHost: () => apiPluginHostRef,
      recipeStore: () => apiRecipeStoreRef,
      // Rebuilt per request, so a search backend configured after boot is
      // picked up without restarting the server.
      toolRunner: () =>
        buildHttpToolRunner(
          workspace,
          buildCodeSearch(
            vecStore,
            () => indexPipeline.getEmbedder(),
            () => indexPipeline.getLastError()
          )
        ),
    });
    // Late-bound refs — populated after PluginHost.load() / once recipes
    // are imported. The route handlers read these per-call.
    let apiPluginHostRef: { list: () => unknown[] } | null = null;
    let apiRecipeStoreRef: {
      list: () => Promise<unknown[]>;
      get: (id: string) => Promise<unknown | null>;
    } | null = null;
    // Recipe store is a module singleton — bind immediately.
    apiRecipeStoreRef = recipeStore;
    registerApiServerHandlers(apiServer);
    // Auto-boot when the user has opted in via AppSettings.
    const initialApiSettings = loadAppSettingsSync();
    if (initialApiSettings.apiServerEnabled) {
      const port = initialApiSettings.apiServerPort ?? 3839;
      apiServer.start(port).catch((err) => {
        logger.warn('[api-server] auto-start failed:', err);
      });
    }

    // Snapshot store — per-turn workspace state engine (Phase 22A).
    const snapshotStore = new SnapshotStore(getDb(), workspace);
    snapshotStore.setWorkspace(workspace.getRoot());
    registerSnapshotHandlers(snapshotStore, () => null);
    // A restore rewrites the tree under the agent — flag every last-read
    // snapshot stale so edits route through the external-change guards
    // instead of acting on pre-restore knowledge.
    snapshotStore.onRestore(() => invalidateAllFileState());

    // Hook snapshot store into workspace changes.
    const _prevOnWorkspaceChangedForSnapshots = onWorkspaceChanged;
    onWorkspaceChanged = (root: string): void => {
      _prevOnWorkspaceChangedForSnapshots(root);
      snapshotStore.setWorkspace(root);
    };

    // Dependency graph — Phase 23A.
    const depGraphParser = new DependencyGraphParser(workspace);
    const depGraphStore = new DependencyGraphStore(depGraphParser, getWindow());
    registerGraphHandlers(depGraphStore);

    // Staged verification runner — Phase 24A.
    // terminalManager was assigned above in this same bootstrap sequence.
    const verificationRunner = new VerificationRunner(workspace, getWindow(), terminalManager!);
    await verificationRunner.loadConfig();
    registerVerifyHandlers(verificationRunner);

    const depGraphRoot = workspace.getRoot();
    if (depGraphRoot) {
      void depGraphStore.build(depGraphRoot).then(() => depGraphStore.watch());
    }

    // Project brain — `.vellum/brain/*.md`. Everything it needs already
    // exists: the import graph above, git's churn, the manifest, and the
    // model the user is working with. Distillation runs on THAT model (user
    // call), so the key is resolved the same way ensureAgent resolves it
    // rather than falling back to a cheaper handle the user did not pick.
    const brainStore = new BrainStore({
      root: () => workspace.getRoot(),
      graph: () => depGraphStore.current(),
      churn: () => brainChurn(gitService, workspace.getRoot()),
      activeModel: () => {
        const selection = getActiveSelection();
        if (!selection) return null;
        return {
          model: selection.model,
          family: familyForModel(selection.provider, selection.model),
        };
      },
      sourceFiles: async () => (await workspace.getAllFiles()).map((f) => f.path),
      faultShapes: () => toolMetrics.faultShapes(workspace.getRoot()),
      callModel: makeActiveModelCall({
        selection: getActiveSelection,
        apiKey: (provider) => store.getApiKey(provider, workspace.getRoot() ?? undefined),
      }),
      now: () => Date.now(),
    });
    registerBrainHandlers(brainStore, getWindow());

    // Hook dependency graph into workspace changes.
    const _prevOnWorkspaceChangedForGraph = onWorkspaceChanged;
    onWorkspaceChanged = (root: string): void => {
      _prevOnWorkspaceChangedForGraph(root);
      depGraphStore.dispose();
      void depGraphStore.build(root).then(() => depGraphStore.watch());
    };

    // Architecture rules engine — Phase 25A (created before chat handlers so the
    // validator can be injected into AgentDeps).
    const archLoader = new ArchitectureLoader(getWindow());
    archLoader.setWorkspace(workspace.getRoot());
    const archValidator = new ArchitectureValidator(archLoader, workspace, depGraphStore);
    registerArchitectureHandlers(archLoader, archValidator);

    // Hook architecture loader into workspace changes.
    const _prevOnWorkspaceChangedForArch = onWorkspaceChanged;
    onWorkspaceChanged = (root: string): void => {
      _prevOnWorkspaceChangedForArch(root);
      archLoader.setWorkspace(root);
    };

    let chatResult: ReturnType<typeof registerChatHandlers>;
    try {
      chatResult = registerChatHandlers(getWindow(), store, workspace, diffQueue, terminalManager, claudeMdLoader, rulesLoader, memoryStore, hookManager, gitService, lsp, chatPersistence, indexPipeline, vecStore, mcpManager, dnaScanner, snapshotStore, depGraphStore, archValidator, ghService, railBrowser, permissionEngine, llmAuditLog, spendManager, toolApprovalQueue, privacyManager, verificationRunner, toolMetrics, toolOutputStore, orgPolicyLoader);
    } catch (err) {
      // Boot-time failure here cascades: every handler registered AFTER this
      // line (PR / Recipe / Voice / Subagent / Background / Spend / Pulse /
      // Security / Audit / Updater / DNA / Snippets / Plugins / …) silently
      // fails to register, so the renderer logs a flood of "No handler
      // registered for X" errors. Log loudly here so the actual cause shows
      // up in the dev console instead of being swallowed by the async whenReady.
      // eslint-disable-next-line no-console
      console.error('[FATAL] registerChatHandlers threw — chat IPC + everything below it will be missing:', err);
      logger.error('[FATAL] registerChatHandlers threw:', err);
      throw err;
    }

    // Wire diff handlers with watcher now that chatResult is available.
    // The FileStateWatcher enables the external-change guard in the overlay.
    registerDiffHandlers(diffQueue, getWindow(), chatResult.getFileStateWatcher());

    // Git IPC handlers — registered here (after chatResult) so we can pass the
    // resolveFastModel closure for commit-message generation.
    registerGitHandlers(gitStatusPoller!, gitService, workspace, async () => {
      const fast = await chatResult.resolveFastModel();
      if (!fast) return null;
      return { provider: fast.fastProvider, model: fast.fastModel, apiKey: fast.fastApiKey };
    });

    // Hook the file watcher into workspace changes so it tracks the new root.
    const _prevOnWorkspaceChangedForFileWatcher = onWorkspaceChanged;
    onWorkspaceChanged = (root: string): void => {
      _prevOnWorkspaceChangedForFileWatcher(root);
      chatResult.restartFileWatcher(root);
    };

    // PR sidebar handlers — Phase 26A.
    registerPrHandlers(ghService, gitService, workspace);

    // Git + GitHub connection: identity, sign-in, repositories, MCP catalog.
    registerGitConnectionHandlers({
      mainWindow: getWindow(),
      connection: gitConnection,
      github: githubService,
      terminal: terminalManager!,
      secrets: store,
      workspace,
      mcp: mcpManager
    });
    // The connection snapshot is per-repository — branch, remotes, upstream —
    // so a folder change makes the cached one a lie about the new one.
    const _prevOnWorkspaceChangedForGitConnection = onWorkspaceChanged;
    onWorkspaceChanged = (root: string): void => {
      _prevOnWorkspaceChangedForGitConnection(root);
      gitConnection.invalidate();
    };

    // `${secret:github:token}` in mcp.json resolves to the PAT when there is
    // one and otherwise to gh's own token — a user signed in through the CLI
    // gets the GitHub MCP server working without pasting anything, and we
    // still store nothing of our own.
    mcpManager.setSecretResolver(async (key) => {
      const stored = await store.getKey(key);
      if (stored) return stored;
      if (key !== GITHUB_TOKEN_KEY) return null;
      try {
        const { execFile } = await import('node:child_process');
        const { promisify } = await import('node:util');
        const { stdout } = await promisify(execFile)('gh', ['auth', 'token'], {
          timeout: 10_000,
          windowsHide: true
        });
        return stdout.trim() || null;
      } catch {
        return null;
      }
    });

    // Recipe store — Phase 27A.
    recipeStore.setWorkspace(workspace.getRoot());
    registerRecipeHandlers(recipeStore);

    // Voice mode — Phase 28A. Uses OpenAI Whisper for transcription.
    subagentManagerInstance = chatResult.subagentManager;
    backgroundManagerInstance = chatResult.backgroundManager;
    registerSubagentHandlers(subagentManagerInstance);
    registerBackgroundHandlers(backgroundManagerInstance, terminalManager);
    // Task plans (`/plan-tasks`): each step a fleet task, started when its
    // parent is done. The runner listens to the fleet itself.
    const taskPlans = new TaskPlanRunner(
      backgroundManagerInstance,
      new TaskPlanStore(path.join(app.getPath('userData'), 'task-plans.json'))
    );
    registerTaskPlanHandlers(taskPlans);
    void taskPlans.advance();
    // Lessons for the project brain from every task whose work lands, in a
    // project that has a brain; proposed in "Needs you", written on a yes.
    const lessons = new LessonHarvester(
      backgroundManagerInstance,
      {
        brainRoot: () => {
          const root = workspace.getRoot();
          return root && existsSync(path.join(root, '.vellum', 'brain')) ? root : null;
        },
        history: (chatId) => chatPersistence.loadHistory(chatId),
        ask: async (system, user) => {
          const selection = getActiveSelection();
          const provider = selection ? getProvider(selection.provider) : undefined;
          const apiKey = selection ? await store.getApiKey(selection.provider, workspace.getRoot() ?? undefined) : null;
          if (!selection || !provider || !apiKey) return null;
          const answer = await oneShotCompletion({
            system,
            user,
            asked: user,
            provider,
            model: selection.model,
            apiKey,
            maxTokens: LESSONS_MAX_TOKENS,
            timeoutMs: LESSONS_TIMEOUT_MS,
            privacy: privacyManager,
            auditLog: llmAuditLog,
            spendManager,
          });
          return answer.ok ? answer.text : null;
        },
        onPending: () => sendToWindow(IPC.Brain.LessonsChanged),
      },
      path.join(app.getPath('userData'), 'pending-lessons.json')
    );
    registerLessonHandlers(lessons, brainStore, getWindow());

    // Automations — the user's scheduled fleet tasks for the bound project.
    // Each run is an ordinary fleet task (worktree, archived transcript), so
    // it is reviewed and merged like any other; ask mode writes nothing and
    // needs no worktree.
    const automationStore = new AutomationStore(path.join(app.getPath('userData'), 'automations.json'));
    if (automationStore.loadFailure) console.warn('[automations]', automationStore.loadFailure);
    const fleet = backgroundManagerInstance;
    const scheduler = new AutomationScheduler({
      store: automationStore,
      dispatch: (a, context, pr, issue) =>
        issue
          ? fleet.dispatch({
              // The issue itself is read into the brief at dispatch; the
              // automation's name, trigger and standing instructions ride along.
              prompt: automationBrief(a, context),
              mode: 'agent',
              isolateInWorktree: true,
              autoOpenPR: false,
              issue,
            })
          : pr?.review
          ? fleet.dispatch({
              // Read-only whatever the automation's mode: the harness, not
              // the model, posts what it found (pr-auto-review.ts).
              prompt: prAutomationBrief(a, context ?? '', buildPrAutoReviewPrompt(pr.number)),
              mode: 'ask',
              isolateInWorktree: true,
              autoOpenPR: false,
              pullRequest: pr.number,
              reviewOnly: true,
            })
          : pr
          ? fleet.dispatch({
              // A PR automation is `/fix-pr` or the red-CI fix, unattended:
              // a worktree on the PR head, the reviewers' threads or the
              // failing jobs' logs read into the brief at dispatch.
              prompt: prAutomationBrief(
                a,
                context ?? '',
                pr.mention
                  ? buildPrMentionPrompt(pr.number, pr.mention)
                  : pr.fixChecks
                    ? buildCiFixPrompt(pr.number)
                    : buildPrFixPrompt(pr.number, null)
              ),
              mode: 'agent',
              isolateInWorktree: true,
              autoOpenPR: false,
              pullRequest: pr.number,
              ...(pr.fixChecks ? { fixChecks: true } : {}),
            })
          : fleet.dispatch({
              prompt: automationBrief(a, context),
              mode: a.mode,
              isolateInWorktree: a.mode !== 'ask',
              autoOpenPR: false,
            }),
      taskStatus: (id) => fleet.list().find((task) => task.id === id)?.status,
      headOf: gitHeadOf,
      pullRequests: ghPullRequestWatch,
      issues: ghIssueWatch,
      onChange: () => sendToWindow(IPC.Automations.Changed),
    });
    automationScheduler = scheduler;
    scheduler.setWorkspaceRoot(workspace.getRoot());
    scheduler.start();
    registerAutomationHandlers(scheduler);
    const _prevOnWorkspaceChangedForAutomations = onWorkspaceChanged;
    onWorkspaceChanged = (root: string): void => {
      _prevOnWorkspaceChangedForAutomations(root);
      scheduler.setWorkspaceRoot(root || null);
    };

    // The repository sentinel — a standing goal for the bound project. Its
    // proposals become ordinary fleet tasks; what it adds is the deciding.
    const sentinelStore = new SentinelStore(path.join(app.getPath('userData'), 'sentinel.json'));
    if (sentinelStore.loadFailure) console.warn('[sentinel]', sentinelStore.loadFailure);
    const signalSources = gitSignalSources(ghPullRequestWatch);
    const sentinel = new RepoSentinel({
      store: sentinelStore,
      signals: (root, looksAt) => gatherSignals(root, signalSources, () => brainStore.promptMap(), looksAt),
      ask: (system, user) => fleet.askModel(system, user),
      dispatch: (_root, p, brief) => fleet.dispatch(proposalDispatch(p, brief)),
      tasks: () => fleet.list().map(taskSummary),
      changedFiles: async (id) => changedFilesOf((await fleet.taskDiff(id)).diff),
      merge: (id) => fleet.mergeTask(id),
      openPr: (id) => fleet.openPRFor(id),
      holdOff: async (kind) => {
        if (chatsRunning() > 0) return 'chat';
        const root = workspace.getRoot();
        if (kind === 'finish' && root && (await gitService.for(root).raw(['status', '--porcelain', '--untracked-files=no']).catch(() => '')).trim()) {
          return 'changes';
        }
        return null;
      },
      sendToRunner: async (runner, p, brief) => {
        if (!remoteTargetOf) throw new Error('Remote runners are not ready yet — try again in a moment.');
        const { task } = await runnerCall<{ task: { id: string } }>(await remoteTargetOf(runner), '/v1/tasks', {
          method: 'POST',
          body: { prompt: brief, mode: 'agent', ...(p.done.length ? { acceptance: p.done } : {}) },
          timeoutMs: RUNNER_DISPATCH_TIMEOUT_MS,
        });
        return { id: task.id };
      },
      proposed: (list) =>
        notifyUser(getWindow(), list.length === 1 ? 'The sentinel has a proposal' : `The sentinel has ${list.length} proposals`, list[0]!.title, { kind: 'sentinel' }),
      onChange: () => sendToWindow(IPC.Sentinel.Changed, sentinel.view()),
    });
    repoSentinel = sentinel;
    sentinel.setWorkspaceRoot(workspace.getRoot());
    sentinel.start();
    fleet.onChange(() => void sentinel.onTasksChanged());
    registerSentinelHandlers(sentinel, () => workspace.getRoot());
    const _prevOnWorkspaceChangedForSentinel = onWorkspaceChanged;
    onWorkspaceChanged = (root: string): void => {
      _prevOnWorkspaceChangedForSentinel(root);
      sentinel.setWorkspaceRoot(root || null);
    };
    remoteTargetOf = registerRemoteHandlers(store, () => mainWindow, async () => {
      const root = workspace.getRoot();
      if (!root) return null;
      return (await gitService.for(root).raw(['remote', 'get-url', 'origin'])).trim() || null;
    }, () => workspace.getRoot()).targetOf;
    registerSuggestionsHandlers(gitService, workspace);

    // Terminal AI — Phase 38. NL-to-shell command + error explainer.
    registerTerminalAIHandlers({
      store,
      getCurrentProvider: chatResult.getCurrentProvider,
    });

    // Spend limits — load persisted limits and wire IPC.
    await spendManager.load();
    registerSpendHandlers(spendManager, () => mainWindow, llmAuditLog);

    // Vellum Pulse — live operational dashboard (Phase 37).
    // gitStatusPoller and backgroundManagerInstance are assigned earlier in this
    // bootstrap sequence and are guaranteed non-null at this point.
    const pulseAggregator = new PulseAggregator(
      () => mainWindow,
      spendManager,
      llmAuditLog,
      gitStatusPoller!,  // assigned above; invariant: always set before this line
      gitService,
      backgroundManagerInstance!,  // assigned via chatResult above; invariant holds
      workspace,
      toolMetrics,
      crashReporter,
      () => chatResult.collectDiagnostics()
    );
    pulseAggregator.start();
    registerPulseHandlers(pulseAggregator);

    // Wire chat-session notifications into Pulse. Aggregator overrides the
    // sessionTokens field with a measured value from the audit log, so the
    // tokens field we pass here is informational only.
    const PROVIDER_LABEL: Record<string, string> = {
      anthropic: 'Anthropic',
      openai: 'OpenAI',
      google: 'Google',
      openrouter: 'OpenRouter',
      groq: 'Groq',
      deepseek: 'DeepSeek',
      ollama: 'Ollama',
    };
    chatResult.subscribeSession((info) => {
      pulseAggregator.notifyChatSession({
        modelId: info.model,
        modelLabel: info.model,
        provider: PROVIDER_LABEL[info.provider] ?? info.provider,
        // Pass the chat mode through verbatim — the Pulse Session card
        // displays this label as-is so users see "agent" / "plan" / "chat"
        // rather than the permission-gate buckets.
        mode: info.mode,
        sessionTokens: info.sessionTokens,
      });
    });

    // Wire tool-execute-end events into Pulse so the Audit card shows real counts.
    chatResult.subscribeToolExecuted((toolName) => {
      pulseAggregator.notifyToolExecuted(toolName);
    });

    // Security review agents — static definitions + subagent dispatch.

    // Audit trail export — Phase 25B.
    registerAuditHandlers(getWindow(), chatPersistence, chatResult.getCurrentChatId);

    // Auto-updater — electron-updater bridge.
    const updaterService = new AutoUpdaterService();
    updaterService.init(getWindow, () => privacyManager.blocksUpdateChecks());
    registerUpdaterHandlers(updaterService);
    // Update detection is near-real-time by user call ("update geldiği gibi
    // boştayken aktifleşip tetiklemesi lazım"): a 5-minute poll while open
    // (the check is one small latest.yml GET against the release CDN — no
    // API rate-limit exposure), plus wake-style triggers so an idle machine
    // notices the moment it comes back: system resume, session unlock, and
    // window focus (throttled). update-downloaded fires an OS notification
    // when the window isn't focused, so an idle user still sees it land.
    const AUTO_CHECK_INTERVAL_MS = 5 * 60 * 1000;
    const FOCUS_CHECK_THROTTLE_MS = 2 * 60 * 1000;
    setTimeout(() => { void updaterService.checkNow(); }, 10_000);
    setInterval(() => { void updaterService.checkNow(); }, AUTO_CHECK_INTERVAL_MS);
    powerMonitor.on('resume', () => { void updaterService.checkNow(); });
    powerMonitor.on('unlock-screen', () => { void updaterService.checkNow(); });
    // App-level focus event — a window-instance 'focus' listener silently
    // never fires if the window is recreated (or getWindow() was momentarily
    // null at wiring time); browser-window-focus survives both.
    let lastFocusCheck = 0;
    app.on('browser-window-focus', () => {
      const now = Date.now();
      if (now - lastFocusCheck < FOCUS_CHECK_THROTTLE_MS) return;
      lastFocusCheck = now;
      void updaterService.checkNow();
    });

    // DNA scanner — workspace structural fingerprint (Phase 15C).
    registerDnaHandlers(dnaScanner, getWindow(), () => workspace.getRoot());

    // Plugin host — Phase 29A. Boots before SkillLoader so plugin
    // skill directories can be registered before the initial skill load.
    const pluginHost = new PluginHost();
    await pluginHost.load();
    registerPluginHandlers(pluginHost, () => mainWindow, orgPolicyLoader);
    // Wire plugin host into the HTTP API ref now that it's loaded.
    apiPluginHostRef = pluginHost;

    // Plugin tool contributions — v1.5 SDK. Re-rebuild on every plugin
    // change so install / enable / disable / uninstall surfaces in the
    // agent's tool list immediately, no app restart required.
    async function refreshPluginTools(): Promise<void> {
      try {
        const contributions = await pluginHost.toolContributions();
        setPluginTools(contributions.map(buildPluginTool));
      } catch (err) {
        logger.warn('[plugins] refreshPluginTools failed:', err);
        setPluginTools([]);
      }
    }
    await refreshPluginTools();
    pluginHost.onChange(() => void refreshPluginTools());

    // Plugin marketplace — remote registry browser + tarball install pipeline.
    const pluginInstaller = new PluginInstaller(pluginHost);
    registerMarketplaceHandlers(pluginInstaller, orgPolicyLoader);

    // VSIX extension loader — installs/parses VSIX; data contributions
    // (themes/grammars/snippets) apply directly; nothing runs extension code.
    const vsixLoader = new VsixLoader();
    await vsixLoader.load();
    registerExtensionHandlers(vsixLoader, () => mainWindow);

    // Snippet store — user + workspace directories, PLUS whatever the
    // installed extensions contribute. Registered after the loader so the
    // getter has something to read; the list is built per call, so an
    // extension installed mid-session shows up without a restart.
    snippetStore.setWorkspace(workspace.getRoot());
    registerSnippetHandlers(snippetStore, getWindow(), () => vsixLoader.list());

    // System clipboard bridge — Electron's native module works regardless of
    // document focus / Permissions API state (unlike navigator.clipboard).
    ipcMain.handle(IPC.Clipboard.WriteText, (_e, text: string) => clipboard.writeText(String(text ?? '')));
    ipcMain.handle(IPC.Clipboard.ReadText, () => clipboard.readText());

    const _prevOnWorkspaceChangedForPresence = onWorkspaceChanged;
    onWorkspaceChanged = (root: string): void => {
      _prevOnWorkspaceChangedForPresence(root);
      discordPresence.update({ workspaceName: root ? path.basename(root) : null });
    };

    // Discord Rich Presence — native, always on with Vellum's own app id.
    // It reports the agent's state, so it listens to the same turn edges the
    // sidebar does.
    onAgentActivity((activity) => discordPresence.update(activity));
    discordPresence.enable(VELLUM_DISCORD_CLIENT_ID);
    if (workspace.getRoot()) {
      discordPresence.update({ workspaceName: path.basename(workspace.getRoot()!) });
    }

    // Hub-mode projects — flat store persisted to userData/projects.json.
    registerScreenshotHandlers();
    registerProjectHandlers((p) => workspace.isScratchPath(p));
    // Repair state written before that guard existed: session sandboxes that
    // were filed under the user's repositories.
    const pruned = pruneScratchProjects((p) => workspace.isScratchPath(p));
    if (pruned > 0) logger.info(`[projects] dropped ${pruned} session sandbox(es) from the repository list`);

    // Skill engine — Phase 16A.
    const skillLoader = new SkillLoader(getWindow());
    skillLoader.setWorkspace(workspace.getRoot());

    // Register enabled plugin skill directories now (before loadAll).
    // addExtraDir is idempotent so the onChange hook below can safely re-call it.
    for (const p of pluginHost.list()) {
      if (p.enabled && p.manifest.contributes?.skills !== false) {
        skillLoader.registerPluginSkillsDir(path.join(p.rootDir, 'skills'));
      }
    }

    // Keep skill dirs in sync when the user enables/disables plugins.
    pluginHost.onChange(() => {
      for (const p of pluginHost.list()) {
        if (p.enabled && p.manifest.contributes?.skills !== false) {
          skillLoader.registerPluginSkillsDir(path.join(p.rootDir, 'skills'));
        }
      }
    });

    await skillLoader.loadAll();
    skillLoader.watch();
    // From here on the agent can reach the catalogue through `run_skill`.
    setSkillLoader(skillLoader);

    // Saved tool output is a cache, not a record — sweep the expired files on
    // boot and hourly after that. Unref'd so it never holds the app open.
    const sweepToolOutput = (): void => {
      toolOutputStore
        .sweep()
        .then((n) => { if (n > 0) logger.info(`[tool-output] swept ${n} expired file(s)`); })
        .catch(() => { /* best-effort */ });
    };
    sweepToolOutput();
    setInterval(sweepToolOutput, 60 * 60 * 1000).unref();

    const skillExecutor = new SkillExecutor(
      skillLoader,
      () => {
        const a = chatResult.getAgent();
        if (!a) throw new Error('No active agent session; send a message first.');
        return a;
      },
      subagentManagerInstance
    );
    registerSkillHandlers(skillLoader, skillExecutor);

    // Custom-agent CRUD handlers — backs the Settings → Agents tab.
    registerAgentsHandlers(getWindow(), workspace);

    // Debate runner — Phase 21B (multi-participant debate + consensus prompting).

    // Re-wire skill loader workspace on folder change.
    const _prevOnWorkspaceChangedSkills = onWorkspaceChanged;
    onWorkspaceChanged = (root: string): void => {
      _prevOnWorkspaceChangedSkills(root);
      skillLoader.setWorkspace(root);
      skillLoader.watch();
      skillLoader.loadAll().catch(() => {});
      recipeStore.setWorkspace(root);
    };

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  }).catch((err) => {
    // Bootstrap failures here cascade silently — no IPC handlers register
    // beyond the throw point, the renderer floods with "No handler" errors,
    // and the only way to see what actually broke is by attaching this catch.
    // eslint-disable-next-line no-console
    console.error('\n[FATAL BOOTSTRAP] whenReady chain rejected — handlers below the throw never registered:\n', err);
    try {
      const fs = require('node:fs') as typeof import('node:fs');
      const p = require('node:path') as typeof import('node:path');
      const logFile = p.join(app.getPath('userData'), 'bootstrap-error.log');
      fs.writeFileSync(
        logFile,
        `${new Date().toISOString()}\n${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`,
        'utf-8'
      );
      // eslint-disable-next-line no-console
      console.error('[FATAL BOOTSTRAP] full stack written to:', logFile);
    } catch { /* ignore secondary failure */ }
  });

  app.on('window-all-closed', () => {
    subagentManagerInstance?.abortAll();
    automationScheduler?.stop();
    repoSentinel?.stop();
    backgroundManagerInstance?.abortAll();
    terminalManager?.disposeAll();
    gitStatusPoller?.stop();
    lsp.stop().catch(() => undefined);
    closeDb();
    if (process.platform !== 'darwin') app.quit();
  });

}
