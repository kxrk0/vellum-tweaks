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
import { readlinkSync } from 'node:fs';

const isWindows = process.platform === 'win32';

/** @typedef {{ pid: number, ppid: number, command: string, startedAt?: number }} ProcInfo */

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
      'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine,Name,CreationDate | ConvertTo-Json -Compress',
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
    startedAt: parseCimDate(r.CreationDate),
  }));
}

/**
 * `ConvertTo-Json` renders a CIM DateTime as `/Date(1789511062964)/` — epoch
 * milliseconds. Anything else (a missing field, a locale surprise, a future
 * PowerShell that emits ISO) returns undefined, and every caller treats an
 * unknown creation time as "no evidence" rather than as a verdict.
 */
function parseCimDate(value) {
  const m = /^\/Date\((-?\d+)\)\/$/.exec(String(value ?? ''));
  if (m) return Number(m[1]);
  const iso = Date.parse(String(value ?? ''));
  return Number.isNaN(iso) ? undefined : iso;
}

function snapshotPosix() {
  const res = spawnSync('ps', ['-eo', 'pid=,ppid=,args='], {
    encoding: 'utf-8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.status !== 0 || !res.stdout) return [];
  const rows = res.stdout
    .split('\n')
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
    .filter(Boolean)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] }));

  // Working directory, for reparented orphans only. See `REPARENT_PPID`.
  // Reading /proc for every process would be both slow and pointless — this is
  // the one shape where the parent chain has stopped being evidence.
  for (const row of rows) {
    if (row.ppid === REPARENT_PPID && couldBeOurs(row.command)) row.cwd = procCwd(row.pid);
  }
  return rows;
}

/**
 * Where a reparented orphan lands.
 *
 * On Windows an orphan keeps its original parent id in the process table, so
 * "the parent is gone" identifies it exactly. On Linux the kernel reparents it
 * to init, whose pid is 1 and which is very much alive — so that test never
 * fires and a leaked process is invisible. This was not theoretical: the
 * guardrail's own orphan fixture went unreported on the Linux CI runner while
 * the canary it leaked was still running.
 */
const REPARENT_PPID = 1;

/** A process's working directory, or null when it cannot be read. */
function procCwd(pid) {
  try {
    return readlinkSync(`/proc/${pid}/cwd`);
  } catch {
    // Not Linux, gone already, or owned by another user — all mean "no evidence".
    return null;
  }
}

/**
 * Whether `child` can really be the child of `parent`.
 *
 * A parent cannot be younger than its child. Windows never clears a process's
 * ParentProcessId when the parent dies and it reissues pids freely, so when a
 * vitest worker happens to receive the pid some long-dead process once had,
 * every orphan still naming that pid appears in the table as OUR descendant.
 * Net 1 of the sweep treats a sampled descendant as knowledge rather than a
 * guess and kills it unfiltered — which is how this sweep killed a screenshot
 * tool the user had open (`Lightshot.exe`, 2026-09-17) and, before it, a chat
 * client's helper twice. `couldBeOurs` cannot help: it only narrows the nets
 * that already know they are guessing.
 *
 * Creation time settles it with no heuristic at all, because a child is
 * started BY its parent and cannot predate it.
 *
 * Rows with no creation time keep the old behaviour. The POSIX snapshot has
 * none and needs none: there the kernel reparents an orphan to init, so a
 * reissued pid never inherits a dead process's children.
 */
function isRealChild(parent, child) {
  if (!parent || parent.startedAt === undefined || child.startedAt === undefined) return true;
  return child.startedAt >= parent.startedAt;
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
    for (const child of byParent.get(pid) ?? []) {
      if (isRealChild(self, child)) queue.push(child.pid);
    }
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
  /^(node|npm|npx|yarn|pnpm|sh|bash|dash|zsh|cmd|powershell|pwsh|conhost|winpty-agent|esbuild|vite|rollup|tsc|tsserver|git|python\d*|deno|bun|electron)(\.(?:exe|cmd|bat))?$/i;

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

/**
 * Decide which live processes belong to a finished test run.
 *
 * Pure on purpose: this is the function that chooses what to kill, and until it
 * was extracted it had no test at all — while twice killing a chat client's
 * helper on this machine. It takes the table as data so a scenario can be
 * written down instead of reproduced.
 *
 *   table    — every live process: { pid, ppid, command }
 *   baseline — pids that existed before the run started
 *   seen     — Map(pid -> command) sampled as descendants during the run
 *   selfPid  — the sweeping process, never a survivor
 *
 * Three nets, in descending confidence:
 *   1. sampled — we watched it be our descendant, and it still has the same
 *      command line. Unfiltered: this one is knowledge, not a guess.
 *   2. orphan by shape — new since we started, parent also new and now gone.
 *      A guess about a shared table, so narrowed by couldBeOurs.
 *   3. children of the claimed — same guess one level down, and it gets the
 *      same filter. Its seed is restricted to pids we can still SEE running
 *      under the command we recorded, because a pid whose process has died can
 *      be reissued to a stranger, and every child of that stranger would
 *      otherwise inherit our claim.
 */
export function selectSurvivors({ table, baseline, seen, selfPid, ownRoot }) {
  const rows = table.filter((p) => p.pid !== selfPid);
  const live = new Set(rows.map((p) => p.pid));
  const ours = new Map();
  const root = ownRoot ? String(ownRoot).replace(/[\\/]+$/, '') : null;

  /**
   * Net 4, Linux only: reparented to init, new since we started, plausible, and
   * WORKING INSIDE OUR OWN DIRECTORY.
   *
   * Net 2 cannot see this one — on Linux the kernel gives an orphan to init, so
   * "the parent is gone" is never true and a leaked process is invisible. Net 1
   * loses the race when a test spawns and detaches between two samples, which
   * is exactly what the orphan fixture does.
   *
   * The cwd is what makes this safe rather than reckless. `ppid === 1` alone
   * matches half the daemons on a machine, and on the CI box it would match the
   * OTHER runner's vitest processes — two runners share that host, and killing a
   * neighbour's test run to enforce our own hygiene is the trade net 2's comment
   * already refused. A process working inside our checkout is ours.
   */
  const isReparentedIntoOurTree = (p) =>
    root !== null &&
    p.ppid === REPARENT_PPID &&
    !baseline.has(p.pid) &&
    typeof p.cwd === 'string' &&
    (p.cwd === root || p.cwd.startsWith(`${root}/`)) &&
    couldBeOurs(p.command);

  for (const p of rows) {
    if (seen.get(p.pid) === p.command) ours.set(p.pid, p);
    else if (
      !baseline.has(p.pid) &&
      !baseline.has(p.ppid) &&
      !live.has(p.ppid) &&
      couldBeOurs(p.command)
    )
      ours.set(p.pid, p);
    else if (isReparentedIntoOurTree(p)) ours.set(p.pid, p);
  }

  const claimed = new Set(ours.keys());
  for (const p of rows) {
    if (seen.get(p.pid) === p.command) claimed.add(p.pid);
  }

  // Net 3 adopts by parent link, so it inherits the same recycled-ppid trap
  // isRealChild exists for — and a bystander with a plausible name (someone
  // else's node daemon) passes couldBeOurs.
  const byPid = new Map(rows.map((p) => [p.pid, p]));

  for (;;) {
    const before = ours.size;
    for (const p of rows) {
      if (
        !ours.has(p.pid) &&
        claimed.has(p.ppid) &&
        isRealChild(byPid.get(p.ppid), p) &&
        couldBeOurs(p.command)
      ) {
        ours.set(p.pid, p);
        claimed.add(p.pid);
      }
    }
    if (ours.size === before) return [...ours.values()];
  }
}

/** Human-readable one-liner for a survivor report. */
export function describeProc(p) {
  const cmd = p.command.length > 140 ? `${p.command.slice(0, 137)}...` : p.command;
  return `  pid ${p.pid} (parent ${p.ppid}) ${cmd}`;
}
