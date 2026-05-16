/**
 * doctor — `vellum doctor` prints a health snapshot. Phase 5
 * implementation. Phase 0 ships a basic version snapshot so users
 * have something useful immediately.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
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

  const lines = [
    `vellum ${version}`,
    `node    ${process.version}`,
    `os      ${os.platform()} ${os.arch()} ${os.release()}`,
    `home    ${homeBase}`,
    `db      ${dbBytes ? `${dbBytes} bytes` : '(not yet created)'}`,
    `cwd     ${process.cwd()}`,
    `workspace  ${opts.workspace}`,
  ];
  process.stdout.write(lines.join('\n') + '\n');
  process.exit(0);
}
