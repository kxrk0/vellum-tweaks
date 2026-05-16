/**
 * doctor — `vellum doctor` health snapshot. Reports versions, paths,
 * the SQLite db size, MCP server status, and plugin counts so users
 * can verify their setup before opening a support thread.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { loadMcpHeadless } from '../bridge/mcp-loader';
import { loadPluginsHeadless } from '../bridge/plugin-loader';
import type { DoctorOptions } from '../types';

export async function runDoctor(opts: DoctorOptions): Promise<void> {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const ROOT = path.resolve(__dirname, '..', '..', '..');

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
    const tmp = new Database(':memory:');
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
  const [mcp, plugins] = await Promise.all([
    loadMcpHeadless(opts.workspace),
    loadPluginsHeadless(),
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
  lines.push(
    `mcp     ${mcp.connectedCount}/${mcp.serverCount} connected · ${mcp.toolCount} tools`
  );
  lines.push(
    `plugin  ${plugins.enabled}/${plugins.total} enabled`
  );

  // ── Env-var coverage for hosted providers ─────────────────────
  const envs: Array<[string, string]> = [
    ['anthropic', 'ANTHROPIC_API_KEY'],
    ['openai', 'OPENAI_API_KEY'],
    ['google', 'GEMINI_API_KEY'],
    ['openrouter', 'OPENROUTER_API_KEY'],
    ['groq', 'GROQ_API_KEY'],
    ['deepseek', 'DEEPSEEK_API_KEY'],
  ];
  const haveKey = envs
    .map(([name, env]) => (process.env[env] ? name : null))
    .filter((x): x is string => Boolean(x));
  lines.push(`keys    ${haveKey.length ? haveKey.join(', ') : '(none set)'}`);

  process.stdout.write(lines.join('\n') + '\n');
  process.exit(0);
}
