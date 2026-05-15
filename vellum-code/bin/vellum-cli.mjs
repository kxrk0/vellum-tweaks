#!/usr/bin/env node
/**
 * vellum-cli — headless batch entry for vellum-code.
 *
 * Usage:
 *   node --experimental-transform-types bin/vellum-cli.mjs \
 *     --task "Explain this codebase" \
 *     --provider anthropic \
 *     --model claude-sonnet-4-6
 *
 * Or via the npm bin alias (after `npm link` or install):
 *   vellum --task "..." --provider anthropic --model claude-sonnet-4-6
 *
 * Requires Node 22+ with --experimental-transform-types support.
 * If the flag is absent, this script re-execs itself with it.
 */

// ─── Self-relaunch with --experimental-transform-types ───────────────────────
// If Node was not started with the TypeScript transform flag, re-exec with it.
// Top-level await is available in ESM, so we can await the import directly.
if (!process.execArgv.includes('--experimental-transform-types')) {
  const { spawnSync } = await import('node:child_process');
  const result = spawnSync(
    process.execPath,
    ['--experimental-transform-types', ...process.execArgv, ...process.argv.slice(1)],
    { stdio: 'inherit', env: { ...process.env, VELLUM_CLI_INNER: '1' } }
  );
  process.exit(result.status ?? 1);
} else {
  await main();
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  // Pre-flag handling (--version, --help) before we touch loader hooks —
  // these should answer fast without spinning up the agent runtime.
  const rawArgs = process.argv.slice(2);
  if (rawArgs.includes('--version') || rawArgs.includes('-v')) {
    const { default: fs } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const { default: path } = await import('node:path');
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
      process.stdout.write(`vellum ${pkg.version}\n`);
    } catch {
      process.stdout.write('vellum (version unknown — package.json missing)\n');
    }
    process.exit(0);
  }
  if (rawArgs.includes('--help') || rawArgs.includes('-h')) {
    process.stdout.write([
      'vellum — headless agent runner',
      '',
      'Usage:',
      '  vellum --task <text> --provider <id> --model <id> [--workspace <path>] [--mode <name>] [--json]',
      '',
      'Required:',
      '  --task <text>           User prompt',
      '  --provider <id>         anthropic | openai | google | openrouter | groq | deepseek | ollama',
      '  --model <id>            Provider-specific model identifier',
      '',
      'Optional:',
      '  --workspace <path>      Workspace root (default: cwd)',
      '  --mode <name>           ask | plan | agent (default: ask, read-only)',
      '  --json                  Emit AgentEvent JSON-lines instead of human-readable',
      '  --version, -v           Print version and exit',
      '  --help, -h              This help',
      '',
      'API keys come from env vars: ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY,',
      'OPENROUTER_API_KEY, GROQ_API_KEY, DEEPSEEK_API_KEY.',
      '',
    ].join('\n'));
    process.exit(0);
  }

  // Register module loader hooks: @shared alias, .ts extension, electron mocks.
  await setupModuleHooks();

  // Parse CLI args.
  const args = parseArgs(rawArgs);

  // Validate required args.
  if (!args.task) fatal('--task is required');
  if (!args.provider) fatal('--provider is required');
  if (!args.model) fatal('--model is required');

  // Resolve API key from env.
  const ENV_MAP = {
    anthropic: 'ANTHROPIC_API_KEY',
    openai: 'OPENAI_API_KEY',
    google: 'GEMINI_API_KEY',
    openrouter: 'OPENROUTER_API_KEY',
    groq: 'GROQ_API_KEY',
    deepseek: 'DEEPSEEK_API_KEY',
    ollama: '',  // Ollama is local, no key needed
  };
  const envVar = ENV_MAP[args.provider];
  if (envVar === undefined) {
    fatal(`Unknown provider: ${args.provider}. Valid: anthropic openai google openrouter groq deepseek ollama`);
  }
  const apiKey = (envVar && process.env[envVar]) || '';
  if (envVar && !apiKey) {
    process.stderr.write(`Missing env var: ${envVar}\n`);
    process.exit(1);
  }

  // Dynamic import of source modules (after loader hooks are registered).
  const { fileURLToPath } = await import('node:url');
  const { default: path } = await import('node:path');
  const { default: os } = await import('node:os');

  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const ROOT = path.resolve(__dirname, '..');

  function srcUrl(rel) {
    return new URL('file:///' + path.join(ROOT, 'src', 'main', rel).replace(/\\/g, '/'));
  }

  // Import provider registry.
  let provider;
  try {
    const registryMod = await import(srcUrl('providers/registry.ts').href);
    provider = registryMod.getProvider(args.provider);
    if (!provider) fatal(`Provider '${args.provider}' not found in registry`);
  } catch (err) {
    fatal(`Failed to load provider registry: ${err.message}`);
  }

  // Import Agent and modes.
  let Agent, getMode, toolsForMode;
  try {
    const agentMod = await import(srcUrl('agent/agent.ts').href);
    Agent = agentMod.Agent;
  } catch (err) {
    fatal(`Failed to load Agent: ${err.message}`);
  }
  try {
    const modesMod = await import(srcUrl('agent/modes.ts').href);
    getMode = modesMod.getMode;
  } catch (err) {
    fatal(`Failed to load modes: ${err.message}`);
  }
  try {
    const registryMod = await import(srcUrl('tools/registry.ts').href);
    toolsForMode = registryMod.toolsForMode;
  } catch (err) {
    fatal(`Failed to load tools registry: ${err.message}`);
  }

  // Resolve mode config.
  const modeId = args.mode;
  const mode = getMode(modeId);
  if (!mode) fatal(`Unknown mode: ${modeId}`);

  // Build tool list; strip write tools in ask mode.
  const WRITE_TOOLS = new Set([
    'write_to_file', 'replace_in_file', 'multi_edit_file',
    'create_directory', 'delete_file', 'delete_directory',
    'rename_file', 'copy_file',
  ]);
  const allTools = toolsForMode(mode);
  const tools = modeId === 'ask'
    ? allTools.filter(t => !WRITE_TOOLS.has(t.definition.name))
    : allTools;

  // Create WorkspaceService.
  let WorkspaceService;
  try {
    const wsMod = await import(srcUrl('workspace/service.ts').href);
    WorkspaceService = wsMod.WorkspaceService;
  } catch (err) {
    fatal(`Failed to load WorkspaceService: ${err.message}`);
  }
  const workspace = new WorkspaceService();
  workspace.setRoot(args.workspace);

  // Stub: DiffApprovalQueue — auto-approve all diffs in agent mode, reject in ask mode.
  const diffQueue = {
    request: (payload) => {
      if (modeId === 'ask') {
        return Promise.resolve({ id: payload.id ?? 'stub', decision: 'reject' });
      }
      return Promise.resolve({ id: payload.id ?? 'stub', decision: 'apply' });
    },
    resolve: () => {},
    pendingCount: () => 0,
  };

  // Stub: TerminalRunner — uses child_process.execSync for execute_command.
  const { execSync } = await import('node:child_process');
  const terminal = {
    run: async (command, cwd, opts) => {
      const runCwd = cwd ?? workspace.getRoot() ?? process.cwd();
      try {
        const output = execSync(command, {
          cwd: runCwd,
          timeout: opts?.timeoutMs ?? 30_000,
          encoding: 'utf8',
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        return { id: 'cli-exec', code: 0, output: String(output) };
      } catch (err) {
        const output = String(err.stdout || '') + String(err.stderr || '');
        return { id: 'cli-exec', code: err.status ?? 1, output, timedOut: err.signal === 'SIGTERM' };
      }
    }
  };

  // Build AgentDeps — only non-optional, Electron-free fields.
  const agentDeps = {
    provider,
    apiKey,
    model: args.model,
    mode,
    tools,
    workspace,
    mainWindow: null,
    diffQueue,
    terminal,
    // All optional Electron/LSP/MCP/persistence deps are absent → agent degrades gracefully.
  };

  // Instantiate and run.
  const agent = new Agent(agentDeps);

  // Set up event listener.
  let fullText = '';
  let errorMessage = null;

  agent.on((event) => {
    if (args.json) {
      process.stdout.write(JSON.stringify(event) + '\n');
      return;
    }
    switch (event.type) {
      case 'text-delta':
        process.stdout.write(event.text);
        fullText += event.text;
        break;
      case 'thinking-delta':
        if (event.text) process.stderr.write('\x1b[2m' + event.text + '\x1b[0m');
        break;
      case 'tool-execute-start':
        process.stderr.write(`\n[tool: ${event.name}]\n`);
        break;
      case 'tool-execute-end':
        if (event.isError) process.stderr.write(`[tool error: ${event.result.slice(0, 120)}]\n`);
        break;
      case 'error':
        errorMessage = event.message;
        process.stderr.write(`\n[agent error] ${event.message}\n`);
        break;
    }
  });

  // Wait for the agent to finish.
  await new Promise((resolve, reject) => {
    const off = agent.on((event) => {
      if (event.type === 'turn-end' || event.type === 'error' || event.type === 'aborted') {
        off();
        resolve();
      }
    });

    agent.sendMessage(args.task).catch((err) => {
      off();
      reject(err);
    });
  });

  if (!args.json && fullText && !fullText.endsWith('\n')) {
    process.stdout.write('\n');
  }

  process.exit(errorMessage ? 1 : 0);
}

// ─── Module loader setup ──────────────────────────────────────────────────────

async function setupModuleHooks() {
  const { register } = await import('node:module');
  const { fileURLToPath } = await import('node:url');
  const { default: path } = await import('node:path');
  const { default: os } = await import('node:os');

  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const ROOT = path.resolve(__dirname, '..');

  const SHARED_BASE = 'file:///' + path.join(ROOT, 'src', 'shared').replace(/\\/g, '/');

  // Electron mock — covers every API surface the vellum-code source touches.
  const electronMockCode = /* js */`
const noop = () => {};
const app = {
  getPath: () => ${JSON.stringify(os.tmpdir())},
  on: noop, whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true, quit: noop,
  isReady: () => true, getName: () => 'vellum-cli', getVersion: () => '0.1.0',
  isPackaged: false,
  getLocale: () => 'en-US',
  setAppUserModelId: noop, setAsDefaultProtocolClient: noop,
  disableHardwareAcceleration: noop,
  getLoginItemSettings: () => ({ openAtLogin: false }),
  setLoginItemSettings: noop,
  getAppPath: () => ${JSON.stringify(os.tmpdir())},
  relaunch: noop, exit: noop,
};
const BrowserWindow = class {
  constructor() {
    this.webContents = { send: noop, openDevTools: noop, getURL: () => '', on: noop, id: 0 };
    this.id = 0;
  }
  on() { return this; }
  once() { return this; }
  isDestroyed() { return true; }
  loadFile() {}
  loadURL() {}
  show() {}
  hide() {}
  focus() {}
  close() {}
  setTitle() {}
  setMenu() {}
  maximize() {}
  unmaximize() {}
  minimize() {}
  isMaximized() { return false; }
  getBounds() { return { x: 0, y: 0, width: 1920, height: 1080 }; }
  static getAllWindows() { return []; }
  static getFocusedWindow() { return null; }
};
const dialog = { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true }), showMessageBox: async () => ({ response: 0 }) };
const ipcMain = { handle: noop, on: noop, removeHandler: noop, removeAllListeners: noop, off: noop };
const safeStorage = { isEncryptionAvailable: () => false, encryptString: (s) => Buffer.from(s), decryptString: (b) => b.toString() };
const shell = { openExternal: () => Promise.resolve(), openPath: () => Promise.resolve('') };
const screen = { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 }, scaleFactor: 1 }), getAllDisplays: () => [] };
const nativeTheme = { shouldUseDarkColors: true, on: noop, themeSource: 'system' };
const globalShortcut = { register: noop, unregister: noop, unregisterAll: noop, isRegistered: () => false };
const systemPreferences = { getMediaAccessStatus: () => 'granted', askForMediaAccess: () => Promise.resolve(true) };
const powerMonitor = { on: noop, getSystemIdleState: () => 'active', getSystemIdleTime: () => 0 };
const clipboard = { writeText: noop, readText: () => '', writeImage: noop, readImage: () => null, clear: noop };
const Tray = class { constructor() {} on() { return this; } setToolTip() {} setContextMenu() {} destroy() {} setImage() {} };
const Menu = { buildFromTemplate: () => ({ popup: noop, closePopup: noop }), setApplicationMenu: noop, getApplicationMenu: () => null };
const MenuItem = class { constructor(opts) { Object.assign(this, opts); } };
const Notification = class { constructor() {} show() {} close() {} on() {} static isSupported() { return false; } };
const contextBridge = { exposeInMainWorld: noop };
const webContents = { getAllWebContents: () => [], fromId: () => null };
const crashReporter = { start: noop, addExtraParameter: noop };
const autoUpdater = { on: noop, checkForUpdatesAndNotify: () => Promise.resolve(null), setFeedURL: noop, quitAndInstall: noop };
const powerSaveBlocker = { start: () => 0, stop: noop, isStarted: () => false };
const desktopCapturer = { getSources: async () => [] };
const protocol = { registerFileProtocol: noop, registerHttpProtocol: noop, handle: noop, registerSchemesAsPrivileged: noop };
const net = { request: () => ({ on: noop, end: noop }) };
export {
  app, BrowserWindow, dialog, ipcMain, safeStorage, shell, screen, nativeTheme,
  globalShortcut, systemPreferences, powerMonitor, clipboard, Tray, Menu, MenuItem,
  Notification, contextBridge, webContents, crashReporter, autoUpdater,
  powerSaveBlocker, desktopCapturer, protocol, net
};
export default {
  app, BrowserWindow, dialog, ipcMain, safeStorage, shell, screen, nativeTheme,
  globalShortcut, systemPreferences, powerMonitor, clipboard, Tray, Menu, MenuItem,
  Notification, contextBridge, webContents, crashReporter, autoUpdater,
  powerSaveBlocker, desktopCapturer, protocol, net
};
`;

  const electronLogCode = /* js */`
const noop = () => {};
const scope = () => logger;
const logger = { info: noop, warn: noop, error: noop, debug: noop, verbose: noop, silly: noop,
  transports: { file: { level: 'info', getFile: () => null }, console: { level: 'warn' } },
  initialize: noop, scope, default: null };
logger.default = logger;
export default logger;
export const { info, warn, error, debug, verbose, initialize } = logger;
`;

  const electronToolkitUtilsCode = /* js */`
export const is = { dev: false, mac: false, windows: process.platform === 'win32', linux: process.platform === 'linux' };
export const optimizer = { watchWindowShortcuts: () => {} };
export const electronApp = { setAppUserModelId: () => {} };
export default { is, optimizer, electronApp };
`;

  const electronUpdaterCode = /* js */`
const noop = () => {};
export const autoUpdater = { on: noop, checkForUpdatesAndNotify: () => Promise.resolve(null), setFeedURL: noop, quitAndInstall: noop };
export default { autoUpdater };
`;

  // minimatch — CJS package installed here is old CommonJS (module.exports = minimatchFn).
  // ESM source does `import { minimatch } from 'minimatch'` which needs a named export.
  // The load hook intercepts the file:// URL and synthesizes the named-export wrapper.
  function enc(code) {
    return 'data:text/javascript,' + encodeURIComponent(code);
  }

  const MOCKS = {
    'electron': enc(electronMockCode),
    'electron-log/main': enc(electronLogCode),
    'electron-log': enc(electronLogCode),
    '@electron-toolkit/utils': enc(electronToolkitUtilsCode),
    'electron-updater': enc(electronUpdaterCode),
  };

  // Resolve minimatch to a file:// URL; the load hook will wrap its CJS exports.
  const { createRequire } = await import('node:module');
  const _req = createRequire(import.meta.url);
  let minimatchFileUrl = '';
  try {
    const mmPath = _req.resolve('minimatch');
    minimatchFileUrl = 'file:///' + mmPath.replace(/\\/g, '/');
  } catch {
    // minimatch not found — provide an empty stub
    MOCKS['minimatch'] = enc(`export const minimatch = () => false; export const Minimatch = class {}; export default minimatch;`);
  }

  const loaderCode = `
const MOCKS = ${JSON.stringify(MOCKS)};
const SHARED_BASE = ${JSON.stringify(SHARED_BASE)};
const MINIMATCH_URL = ${JSON.stringify(minimatchFileUrl)};

export function resolve(specifier, ctx, nextResolve) {
  if (MOCKS[specifier]) return { shortCircuit: true, url: MOCKS[specifier] };
  if (specifier === 'minimatch' && MINIMATCH_URL) return { shortCircuit: true, url: MINIMATCH_URL + '?vellum-wrap=1' };
  if (specifier.startsWith('@shared/')) {
    const rel = specifier.slice('@shared/'.length);
    return nextResolve(SHARED_BASE + '/' + rel + '.ts', ctx);
  }
  // Resolve extension-less relative/absolute TS imports.
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !specifier.match(/\\.[a-z]+$/i)) {
    return nextResolve(specifier + '.ts', ctx);
  }
  return nextResolve(specifier, ctx);
}

export async function load(url, ctx, nextLoad) {
  // Intercept minimatch CJS module — synthesize named ESM exports.
  if (url.endsWith('?vellum-wrap=1')) {
    const realUrl = url.slice(0, -'?vellum-wrap=1'.length);
    // Synthesize named ESM exports for the CJS minimatch module.
    const source = \`
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const _r = createRequire(fileURLToPath(\${JSON.stringify(realUrl)}));
const _m = _r('minimatch');
const _minimatch = typeof _m === 'function' ? _m : (_m.minimatch ?? (() => false));
export const minimatch = _minimatch;
export const Minimatch = _m.Minimatch ?? class {};
export const filter = _m.filter ?? (() => []);
export const sep = _m.sep ?? '/';
export const GLOBSTAR = _m.GLOBSTAR ?? Symbol('GLOBSTAR');
export const defaults = _m.defaults ?? (() => ({}));
export default _m;
\`;
    return { format: 'module', source, shortCircuit: true };
  }
  return nextLoad(url, ctx);
}
`;

  register('data:text/javascript,' + encodeURIComponent(loaderCode), import.meta.url);
}

// ─── Arg parser ───────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const result = {
    task: '',
    workspace: process.cwd(),
    provider: '',
    model: '',
    mode: 'ask',
    json: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '--task':       result.task = argv[++i] ?? ''; break;
      case '--workspace':  result.workspace = argv[++i] ?? process.cwd(); break;
      case '--provider':   result.provider = argv[++i] ?? ''; break;
      case '--model':      result.model = argv[++i] ?? ''; break;
      case '--mode':       result.mode = argv[++i] ?? 'ask'; break;
      case '--json':       result.json = true; break;
      default:
        if (a.startsWith('--task='))      result.task = a.slice(7);
        else if (a.startsWith('--workspace=')) result.workspace = a.slice(12);
        else if (a.startsWith('--provider=')) result.provider = a.slice(11);
        else if (a.startsWith('--model='))   result.model = a.slice(8);
        else if (a.startsWith('--mode='))    result.mode = a.slice(7);
        break;
    }
  }

  return result;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fatal(msg) {
  process.stderr.write(`[vellum-cli] error: ${msg}\n`);
  process.exit(1);
}
