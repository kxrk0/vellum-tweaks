/**
 * doctor — `vellum doctor` health snapshot. Reports versions, paths,
 * the SQLite db size, MCP server status, and plugin counts so users
 * can verify their setup before opening a support thread.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { loadMcpHeadless } from '../bridge/mcp-loader';
import { loadPluginsHeadless } from '../bridge/plugin-loader';
import { listKeyStatus } from '../bridge/secret-store';
import {
  mcpLine,
  pluginLine,
  skillsLine,
  lspLine,
  archLine,
  instructionsLine,
} from './doctor-lines';
import { probeLsp } from '../bridge/lsp-probe';
import { probeArchitecture } from '../bridge/arch-probe';
import { probeInstructions } from '../bridge/instructions-probe';
import { loadSkillsHeadless } from '../bridge/skill-loader';
import { parseCrashLog, summarizeCrashes } from '../../main/crash/crash-reporter';
import { collapseTeardown, collapseRepeats, isDevReloadTransient } from '../../main/crash/teardown';
import type { DoctorOptions } from '../types';

/**
 * The package root, found by walking up rather than by counting directories.
 *
 * This module runs from `src/cli/sub-commands/` in a checkout and from
 * `dist/cli/` inside the published bundle, so the depth differs between the
 * two — and a hard-coded `../../..` landed ABOVE the package once installed,
 * which is why a published `vellum doctor` reported its version as "unknown".
 *
 * The `name` check is the load-bearing half: without it the walk would happily
 * find the *consumer's* package.json — the one sitting above node_modules —
 * and report their version as ours.
 */
function packageRoot(start: string): string | null {
  let dir = start;
  for (let i = 0; i < 5; i += 1) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
      if (pkg?.name === 'vellum-code') return dir;
    } catch {
      /* no readable package.json here — keep walking */
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}


function chmod600(p: string): void {
  try {
    if (fs.existsSync(p)) fs.chmodSync(p, 0o600);
  } catch {
    /* best effort */  }
}

function fixCommonIssues(opts: DoctorOptions): string[] {
  const fixed: string[] = [];
  const home = path.join(os.homedir(), '.vellum', 'cli');
  try {
    fs.mkdirSync(home, { recursive: true });
    fixed.push(`mkdir -p ${home}`);
  } catch {
    /* swallow */
  }
  // Tighten perms on secret files where applicable.
  const sensitive = [
    path.join(home, 'secrets.json'),
    path.join(home, 'history.json'),
    path.join(home, 'last-session.json'),
  ];
  for (const f of sensitive) {
    if (fs.existsSync(f)) {
      chmod600(f);
      fixed.push(`chmod 600 ${path.basename(f)}`);
    }
  }
  // Try the sqlite probe; if it fails, kick `vellum rebuild` for
  // the user (sync inherit so they see the build progress).
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('better-sqlite3');
  } catch {
    process.stdout.write(
      '\nbetter-sqlite3 ABI mismatch — running `npm rebuild better-sqlite3 --build-from-source`…\n'
    );
    const __filename = fileURLToPath(import.meta.url);
    const __dirname = path.dirname(__filename);
    const ROOT = packageRoot(__dirname) ?? path.resolve(__dirname, '..', '..', '..');
    const r = spawnSync(
      process.platform === 'win32' ? 'npm.cmd' : 'npm',
      ['rebuild', 'better-sqlite3', '--build-from-source'],
      { cwd: ROOT, stdio: 'inherit', windowsHide: true }
    );
    if (r.status === 0) fixed.push('rebuilt better-sqlite3 (CLI ABI)');
    else fixed.push('better-sqlite3 rebuild attempted (see output)');
  }
  // Prune corrupted history JSON if it doesn't parse.
  const historyFile = path.join(home, 'history.json');
  try {
    if (fs.existsSync(historyFile)) {
      const raw = fs.readFileSync(historyFile, 'utf8');
      JSON.parse(raw);
    }
  } catch {
    fs.unlinkSync(historyFile);
    fixed.push('pruned corrupted history.json');
  }
  void opts;
  return fixed;
}

/** Electron's userData for a profile, without Electron: the same paths
 *  `app.getPath('userData')` resolves to on each platform. */
function desktopUserData(profile: string): string {
  if (process.platform === 'win32') {
    return path.join(process.env['APPDATA'] ?? path.join(os.homedir(), 'AppData', 'Roaming'), profile);
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', profile);
  }
  return path.join(process.env['XDG_CONFIG_HOME'] ?? path.join(os.homedir(), '.config'), profile);
}

export async function runDoctor(opts: DoctorOptions): Promise<void> {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const ROOT = packageRoot(__dirname) ?? path.resolve(__dirname, '..', '..', '..');

  let version = 'unknown';
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    version = pkg.version ?? 'unknown';
  } catch {
    // version stays 'unknown'
  }

  const homeBase = path.join(os.homedir(), '.vellum', 'cli');
  const dbPath = path.join(homeBase, 'vellum.db');
  let dbBytes = 0;
  try {
    dbBytes = fs.statSync(dbPath).size;
  } catch {
    // db not yet created
  }

  // Better-sqlite3 ships a native binding compiled for the Electron
  // app's Node version. If the host Node is on a different ABI we
  // surface that here so users know why persistence doesn't work.
  let sqliteOk = false;
  let sqliteFullMsg = '';
  try {
    const Database = (await import('better-sqlite3')).default;
    // Probe through the same path the CLI persistence uses: prefer the
    // host-ABI binding the postinstall saves; fall back to the stock
    // (Electron-ABI) binding, which is what actually mismatches.
    const { hostBindingPath } = await import('../bridge/persistence');
    const hostBinding = hostBindingPath();
    const tmp = hostBinding
      ? new Database(':memory:', { nativeBinding: hostBinding })
      : new Database(':memory:');
    tmp.close();
    sqliteOk = true;
  } catch (err) {
    sqliteFullMsg = (err as Error).message;
  }

  const lines: string[] = [
    `vellum ${version}`,
    `node    ${process.version}`,
    `os      ${os.platform()} ${os.arch()} ${os.release()}`,
    `home    ${homeBase}`,
    `db      ${dbBytes ? `${dbBytes} bytes` : '(not yet created)'}`,
    `cwd     ${process.cwd()}`,
    `workspace  ${opts.workspace}`,
  ];

  // ── MCP + plugins ──────────────────────────────────────────────
  // Run in parallel; both swallow their own errors and return zero
  // counts when their subsystem isn't usable from CLI yet.
  const [mcp, plugins, skills, lsp, arch, instructions] = await Promise.all([
    loadMcpHeadless(opts.workspace),
    loadPluginsHeadless(),
    loadSkillsHeadless(opts.workspace),
    probeLsp(opts.workspace),
    probeArchitecture(opts.workspace),
    probeInstructions(opts.workspace),
  ]);

  if (sqliteOk) {
    lines.push('sqlite  ok');
  } else {
    // Short, actionable message — full error is too verbose for /doctor.
    const reason = sqliteFullMsg.includes('NODE_MODULE_VERSION')
      ? 'ABI mismatch with Electron build'
      : (sqliteFullMsg.split('\n')[0] ?? 'unknown').slice(0, 60);
    lines.push(`sqlite  unavailable — ${reason}`);
    lines.push('        fix: run `vellum rebuild` (one-time)');
  }
  lines.push(mcpLine(mcp));
  lines.push(pluginLine(plugins));
  lines.push(skillsLine(skills));
  lines.push(lspLine(lsp));
  lines.push(archLine(arch));
  lines.push(instructionsLine(instructions));

  // ── Key coverage ──────────────────────────────────────────────
  // Through listKeyStatus, not a hand-written env list: this scanned only
  // `process.env` and had its own copy of the provider names, so `doctor`
  // reported "(none set)" while `keys list` on the same machine showed a key
  // on file. A health check that disagrees with the thing it is checking is
  // worse than no health check.
  const haveKey = listKeyStatus()
    .filter((s) => s.source !== 'none')
    .map((s) => `${s.provider} (${s.source})`);
  lines.push(`keys    ${haveKey.length ? haveKey.join(', ') : '(none set)'}`);

  // ── Desktop crashes, last 7 days ──────────────────────────────
  // The desktop app writes crashes.jsonl under its own userData and nothing
  // read it: a CSP rule that broke syntax highlighting in every packaged build
  // sat there as five identical lines. Same machine, same user — a health
  // check that ignores the one log where the app says what is wrong is not a
  // health check. Both the release and the dev profile are looked at.
  for (const profile of ['vellum-code', 'vellum-code-dev']) {
    const crashPath = path.join(desktopUserData(profile), 'crashes.jsonl');
    let raw: string;
    try {
      raw = fs.readFileSync(crashPath, 'utf8');
    } catch {
      continue;
    }
    // A process tree going down produces one row per service Electron
    // loses — six in twenty-seven milliseconds on this machine, all
    // `exitCode: -1`. Ranked by count that read as the app's dominant
    // failure; it was a taskkill. Folded here rather than suppressed at
    // write time, because the rows are evidence.
    // And a burst of the SAME error is one event too. Measured on this
    // machine: 184 identical "Object has been destroyed" rejections inside
    // 0.1s as a window closed with broadcasts still queued. Folding the whole
    // file takes 200 rows to 17. That burst is older than the seven days
    // below, so it is not what this line prints today — it is for the burst
    // that just happened, which is the only one anybody can act on.
    const rows = collapseRepeats(collapseTeardown(parseCrashLog(raw)));
    // An error against a hot-replaced module version cannot be reproduced —
    // the module was superseded seconds later, and every import those rows
    // name is present today. Counted separately so the report's top line is
    // something someone can act on.
    const live = rows.filter((r) => !isDevReloadTransient(r));
    const transient = rows.length - live.length;
    const summary = summarizeCrashes(live);
    const aside = transient > 0 ? ` (+${transient} from hot reloads, not reproducible)` : '';
    if (summary.total === 0) {
      lines.push(`crash   ${profile}: none in 7d${aside}`);
      continue;
    }
    lines.push(`crash   ${profile}: ${summary.total} in 7d${aside}`);
    for (const c of summary.classes) {
      lines.push(`        ${String(c.count).padStart(3)}×  ${c.message}`);
    }
  }

  process.stdout.write(lines.join('\n') + '\n');

  // `--fix` mode: auto-repair common issues then re-run the snapshot.
  // We treat the argv presence of `--fix` as the trigger (cac would
  // require us to plumb a flag through; this keeps doctor a one-arg
  // sub-command).
  if (process.argv.includes('--fix')) {
    process.stdout.write('\nApplying fixes…\n');
    const repaired = fixCommonIssues(opts);
    if (repaired.length === 0) {
      process.stdout.write('  (nothing needed repair)\n');
    } else {
      for (const r of repaired) process.stdout.write(`  ✓ ${r}\n`);
    }
  }

  process.exit(0);
}
