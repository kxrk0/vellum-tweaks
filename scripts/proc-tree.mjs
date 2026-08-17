/**
 * Process-tree inspection for the test guardrail.
 *
 * A test runner that is merely "killed" is not enough on Windows: terminating
 * the runner leaves its grandchildren (vitest workers, shells a test spawned)
 * running and reparented, which is exactly how four vitest runs sat burning a
 * core for fourteen hours unnoticed. Everything here works from a single
 * snapshot of the process table so a dead parent's pid can still be followed —
 * an orphan keeps its original parent id in the table.
 */
import { spawnSync } from 'node:child_process';

const isWindows = process.platform === 'win32';

/** @typedef {{ pid: number, ppid: number, command: string }} ProcInfo */

/** @returns {ProcInfo[]} every process visible to this user. */
export function snapshotProcesses() {
  return isWindows ? snapshotWindows() : snapshotPosix();
}

function snapshotWindows() {
  const res = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine,Name | ConvertTo-Json -Compress',
    ],
    { encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024, windowsHide: true }
  );
  if (res.status !== 0 || !res.stdout) return [];
  let rows;
  try {
    rows = JSON.parse(res.stdout);
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) rows = [rows];
  return rows.map((r) => ({
    pid: Number(r.ProcessId),
    ppid: Number(r.ParentProcessId),
    command: String(r.CommandLine ?? r.Name ?? ''),
  }));
}

function snapshotPosix() {
  const res = spawnSync('ps', ['-eo', 'pid=,ppid=,args='], {
    encoding: 'utf-8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.status !== 0 || !res.stdout) return [];
  return res.stdout
    .split('\n')
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
    .filter(Boolean)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] }));
}

/**
 * Every transitive descendant of `rootPid` in `procs`, deepest last.
 * `rootPid` itself is included when it is still in the table.
 */
export function descendantsOf(rootPid, procs) {
  const byParent = new Map();
  for (const p of procs) {
    const siblings = byParent.get(p.ppid);
    if (siblings) siblings.push(p);
    else byParent.set(p.ppid, [p]);
  }
  const out = [];
  const seen = new Set();
  const queue = [rootPid];
  while (queue.length > 0) {
    const pid = queue.shift();
    if (seen.has(pid)) continue; // a recycled pid could otherwise loop forever
    seen.add(pid);
    const self = procs.find((p) => p.pid === pid);
    if (self && pid !== rootPid) out.push(self);
    for (const child of byParent.get(pid) ?? []) queue.push(child.pid);
  }
  const root = procs.find((p) => p.pid === rootPid);
  return root ? [root, ...out] : out;
}

/** Kill a process and everything below it. Best-effort; never throws. */
export function killTree(pid) {
  if (isWindows) {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    return;
  }
  // POSIX: walk the snapshot ourselves rather than relying on a process group,
  // because a test may have spawned a child into a group of its own.
  const procs = snapshotProcesses();
  for (const p of descendantsOf(pid, procs).reverse()) {
    try {
      process.kill(p.pid, 'SIGKILL');
    } catch {
      /* already gone */
    }
  }
}

/**
 * Executables a Node test run can plausibly leave behind.
 *
 * The orphan heuristic in run-tests.mjs — "new since we started, and its parent
 * is gone too" — runs against a process table shared with the whole machine. A
 * chat client that respawned a helper mid-run matched that shape exactly, and
 * the sweep killed it. Killing a stranger's process to enforce our own test
 * hygiene is not a trade worth making. Sampled descendants are known to be ours
 * and stay unfiltered; only the guess is narrowed to what a test could actually
 * have spawned.
 */
const SPAWNABLE =
  /^(node|npm|npx|yarn|pnpm|sh|bash|dash|zsh|cmd|powershell|pwsh|conhost|winpty-agent|esbuild|vite|rollup|tsc|tsserver|git|python\d*|deno|bun|electron)(\.exe)?$/i;

const basename = (p) => p.split(/[\\/]/).pop() ?? '';

/** Leading executable of a command line, without path or quotes. */
export function executableName(command) {
  const trimmed = String(command ?? '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('"')) {
    const end = trimmed.indexOf('"', 1);
    if (end !== -1) return basename(trimmed.slice(1, end));
  }
  const first = trimmed.split(/\s+/)[0] ?? '';
  if (/\.exe$/i.test(first)) return basename(first);
  // An unquoted Windows path may contain spaces — node itself usually lives at
  // "C:\Program Files\nodejs\node.exe" — so the first space is not the end of
  // the executable. The extension is. Only extend when the first token already
  // looks like a path, or `sh -c "… foo.exe"` would report foo.exe.
  if (/^[a-z]:[\\/]|^\\\\|^\//i.test(first)) {
    const exe = /^(.*?\.exe)(\s|$)/i.exec(trimmed);
    if (exe) return basename(exe[1]);
  }
  return basename(first);
}

/** Whether an orphan could belong to a Node test run at all. */
export function couldBeOurs(command) {
  return SPAWNABLE.test(executableName(command));
}

/** Human-readable one-liner for a survivor report. */
export function describeProc(p) {
  const cmd = p.command.length > 140 ? `${p.command.slice(0, 137)}...` : p.command;
  return `  pid ${p.pid} (parent ${p.ppid}) ${cmd}`;
}
