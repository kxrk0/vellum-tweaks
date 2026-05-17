import { promises as fs } from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { runPowerShell } from '../core/powershell';
import { logger } from '../core/logger';

/**
 * Boost-time process suspender. Freezes a curated set of background apps
 * (Discord, Spotify, Chrome, etc.) at the kernel level via NtSuspendProcess
 * for the duration of a game session, then resumes them on exit.
 *
 * Why not just kill them? Because killing loses state — Discord's call
 * connection drops, Chrome's tabs get a session-restore prompt, Spotify
 * loses queue position. Suspending freezes them in place: zero CPU,
 * working set quickly paged out, but state preserved. On resume they
 * simply continue.
 *
 * Why a curated list? Suspending a system service or a game launcher
 * dependency would brick the session. The list below is restricted to
 * end-user apps that have NO role in launching/running games. Steam,
 * Riot Client, Epic, Battle.net, EA App, etc. are intentionally absent
 * because games depend on them.
 */

/**
 * Process names eligible for boost-time suspension. Match is case-insensitive
 * on the exact basename. We DO NOT include any launcher process — Steam,
 * Riot, Battle.net, Ubisoft, EA, Rockstar, Epic, GOG are all gaming-critical
 * and stay alive throughout the session.
 */
const SUSPEND_CANDIDATES = [
  // Chat / voice
  'Discord.exe',
  'DiscordPTB.exe',
  'DiscordCanary.exe',
  'slack.exe',
  'Telegram.exe',
  'Skype.exe',
  'Zoom.exe',
  'WhatsApp.exe',
  // Music / streaming
  'Spotify.exe',
  // Browsers — biggest RAM consumers; pre-fetched tabs eat memory bandwidth
  'chrome.exe',
  'msedge.exe',
  'firefox.exe',
  'opera.exe',
  'brave.exe',
  'vivaldi.exe',
  // Office / productivity that's typically left running
  'OUTLOOK.EXE',
  'WINWORD.EXE',
  'EXCEL.EXE',
  'POWERPNT.EXE',
  // Note apps + cloud sync
  'Notion.exe',
  'Obsidian.exe',
  'Dropbox.exe',
  'OneDrive.exe'
] as const;

interface SuspendedProc {
  /** Process ID at suspend time. By next boot this PID may have been
   *  recycled to a different process — recovery code must verify the
   *  image name matches before resuming. */
  pid: number;
  /** Image name (basename) of the suspended exe. */
  name: string;
}

interface SuspendSnapshot {
  procs: SuspendedProc[];
  /** Wall-clock when suspended, for log / debugging. */
  ts: number;
}

function snapshotPath(): string {
  return path.join(app.getPath('userData'), 'suspender-pending.json');
}

async function writeSnapshot(snap: SuspendSnapshot): Promise<void> {
  await fs.mkdir(path.dirname(snapshotPath()), { recursive: true });
  await fs.writeFile(snapshotPath(), JSON.stringify(snap), 'utf-8');
}

async function readSnapshot(): Promise<SuspendSnapshot | null> {
  try {
    const raw = await fs.readFile(snapshotPath(), 'utf-8');
    return JSON.parse(raw) as SuspendSnapshot;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.warn('suspender snapshot read failed:', err);
    }
    return null;
  }
}

async function deleteSnapshot(): Promise<void> {
  try {
    await fs.unlink(snapshotPath());
  } catch {
    /* missing is fine */
  }
}

/**
 * P/Invoke wrapper. Compiled once per PS session via Add-Type and cached
 * by name lookup on subsequent invocations.
 *
 * NtSuspendProcess / NtResumeProcess are undocumented but stable since NT4
 * — Windows internals like Process Hacker rely on them. They take a
 * process handle opened with PROCESS_SUSPEND_RESUME (0x0800) rights.
 */
const PINVOKE = `
if (-not ('VellumProc' -as [type])) {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class VellumProc {
  public const uint PROCESS_SUSPEND_RESUME = 0x0800;

  [DllImport("ntdll.dll")]
  public static extern uint NtSuspendProcess(IntPtr hProcess);

  [DllImport("ntdll.dll")]
  public static extern uint NtResumeProcess(IntPtr hProcess);

  [DllImport("kernel32.dll", SetLastError=true)]
  public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);

  [DllImport("kernel32.dll")]
  public static extern bool CloseHandle(IntPtr h);
}
"@
}
`.trim();

interface ProcRow {
  pid: number;
  name: string;
}

/**
 * Single tasklist call → list of (pid, name) pairs for every process
 * whose image name matches one of `wanted` (case-insensitive). We use
 * tasklist's CSV mode instead of Get-Process because tasklist is faster
 * and doesn't require WMI/CIM.
 */
async function listMatchingProcs(wanted: readonly string[]): Promise<ProcRow[]> {
  const r = await runPowerShell('tasklist /NH /FO CSV', { timeoutMs: 8_000 });
  if (!r.ok) return [];
  const wantedLower = new Set(wanted.map((n) => n.toLowerCase()));
  const out: ProcRow[] = [];
  for (const line of r.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    // CSV format: "Image Name","PID","Session Name","Session#","Mem Usage"
    const m = line.match(/^"([^"]+)","(\d+)"/);
    if (!m) continue;
    const name = m[1]!;
    const pid = Number(m[2]);
    if (wantedLower.has(name.toLowerCase())) {
      out.push({ pid, name });
    }
  }
  return out;
}

async function suspendPids(pids: number[]): Promise<number> {
  if (pids.length === 0) return 0;
  const list = pids.join(',');
  const ps = `
    ${PINVOKE}
    $count = 0
    foreach ($pid in @(${list})) {
      $h = [VellumProc]::OpenProcess([VellumProc]::PROCESS_SUSPEND_RESUME, $false, $pid)
      if ($h -ne [IntPtr]::Zero) {
        $rc = [VellumProc]::NtSuspendProcess($h)
        [VellumProc]::CloseHandle($h) | Out-Null
        if ($rc -eq 0) { $count++ }
      }
    }
    "OK $count"
  `;
  const r = await runPowerShell(ps, { timeoutMs: 15_000 });
  if (!r.ok) {
    logger.warn('suspendPids ps failed:', r.stderr);
    return 0;
  }
  const m = r.stdout.match(/OK\s+(\d+)/);
  return m ? Number(m[1]) : 0;
}

async function resumePids(pids: number[]): Promise<number> {
  if (pids.length === 0) return 0;
  const list = pids.join(',');
  const ps = `
    ${PINVOKE}
    $count = 0
    foreach ($pid in @(${list})) {
      $h = [VellumProc]::OpenProcess([VellumProc]::PROCESS_SUSPEND_RESUME, $false, $pid)
      if ($h -ne [IntPtr]::Zero) {
        $rc = [VellumProc]::NtResumeProcess($h)
        [VellumProc]::CloseHandle($h) | Out-Null
        if ($rc -eq 0) { $count++ }
      }
    }
    "OK $count"
  `;
  const r = await runPowerShell(ps, { timeoutMs: 15_000 });
  if (!r.ok) {
    logger.warn('resumePids ps failed:', r.stderr);
    return 0;
  }
  const m = r.stdout.match(/OK\s+(\d+)/);
  return m ? Number(m[1]) : 0;
}

/**
 * Snapshot which candidate processes are currently running and suspend
 * them all. Persists to disk so a Vellum crash mid-game doesn't leave the
 * user with frozen Discord/Chrome forever.
 */
export async function suspendBackground(): Promise<{
  ok: boolean;
  count: number;
  procs: SuspendedProc[];
}> {
  const found = await listMatchingProcs(SUSPEND_CANDIDATES);
  if (found.length === 0) {
    return { ok: true, count: 0, procs: [] };
  }
  const snap: SuspendSnapshot = {
    ts: Date.now(),
    procs: found.map((p) => ({ pid: p.pid, name: p.name }))
  };
  // Write the snapshot BEFORE we suspend — if the suspend call blows up
  // halfway through we still have a record of what to resume on next boot.
  await writeSnapshot(snap);
  const count = await suspendPids(found.map((p) => p.pid));
  logger.info(`Suspended ${count}/${found.length} background processes`);
  return { ok: true, count, procs: snap.procs };
}

/**
 * Resume from the on-disk snapshot. Returns the count actually resumed —
 * any process that exited while suspended (rare, but a user could kill
 * Chrome via Task Manager) just gets dropped.
 */
export async function resumeFromSnapshot(): Promise<number> {
  const snap = await readSnapshot();
  if (!snap || snap.procs.length === 0) {
    await deleteSnapshot();
    return 0;
  }
  const pids = snap.procs.map((p) => p.pid);
  const count = await resumePids(pids);
  await deleteSnapshot();
  logger.info(`Resumed ${count}/${snap.procs.length} previously-suspended processes`);
  return count;
}

/**
 * Boot-time recovery: same idea as the dispconfig / gpu-overrides recovery
 * helpers. If Vellum was killed mid-game with processes still suspended,
 * resume them on next launch so the user isn't stuck with frozen apps.
 */
export async function recoverPendingSuspended(): Promise<void> {
  const snap = await readSnapshot();
  if (!snap || snap.procs.length === 0) {
    await deleteSnapshot();
    return;
  }
  logger.info(
    `Found orphan suspender snapshot (${snap.procs.length} procs) — resuming`
  );
  await resumeFromSnapshot();
}
