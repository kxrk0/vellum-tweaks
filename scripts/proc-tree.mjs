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

/** Human-readable one-liner for a survivor report. */
export function describeProc(p) {
  const cmd = p.command.length > 140 ? `${p.command.slice(0, 137)}...` : p.command;
  return `  pid ${p.pid} (parent ${p.ppid}) ${cmd}`;
}
