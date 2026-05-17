import { spawn, type SpawnOptions } from 'node:child_process';
import { logger } from './logger';

export interface PsResult {
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface PsOptions {
  timeoutMs?: number;
  input?: string;
}

const DEFAULT_TIMEOUT = 30_000;

/**
 * Run a PowerShell script. Always uses -ExecutionPolicy Bypass -NoProfile
 * with a hard timeout. Returns combined stdout/stderr; never throws on non-zero
 * exit unless the process truly fails to launch — caller decides via .ok.
 */
export function runPowerShell(script: string, opts: PsOptions = {}): Promise<PsResult> {
  const timeout = opts.timeoutMs ?? DEFAULT_TIMEOUT;
  const args = [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-OutputFormat',
    'Text',
    '-Command',
    '-'
  ];

  const spawnOpts: SpawnOptions = { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] };

  return new Promise((resolve) => {
    const child = spawn('powershell.exe', args, spawnOpts);
    let stdout = '';
    let stderr = '';
    let killed = false;

    const timer = setTimeout(() => {
      killed = true;
      try {
        child.kill('SIGTERM');
      } catch {
        /* noop */
      }
      logger.warn(`PowerShell timed out after ${timeout}ms; script: ${script.slice(0, 200)}…`);
    }, timeout);

    child.stdout?.on('data', (d) => (stdout += d.toString()));
    child.stderr?.on('data', (d) => (stderr += d.toString()));

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, exitCode: -1, stdout, stderr: stderr + String(err) });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      if (killed) {
        resolve({ ok: false, exitCode: -2, stdout, stderr: stderr + '\n[timeout]' });
        return;
      }
      resolve({ ok: (code ?? 1) === 0, exitCode: code ?? 1, stdout, stderr });
    });

    if (opts.input) {
      try {
        child.stdin?.write(opts.input);
      } catch {
        /* noop */
      }
    }
    child.stdin?.write(script);
    child.stdin?.end();
  });
}

/**
 * Run reg.exe directly with arguments — preferred for registry edits since
 * it's faster and doesn't require PowerShell parsing.
 */
export function runReg(args: string[], opts: PsOptions = {}): Promise<PsResult> {
  const timeout = opts.timeoutMs ?? DEFAULT_TIMEOUT;
  const spawnOpts: SpawnOptions = { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] };
  return new Promise((resolve) => {
    const child = spawn('reg.exe', args, spawnOpts);
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {
        /* noop */
      }
    }, timeout);
    child.stdout?.on('data', (d) => (stdout += d.toString()));
    child.stderr?.on('data', (d) => (stderr += d.toString()));
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, exitCode: -1, stdout, stderr: stderr + String(err) });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: (code ?? 1) === 0, exitCode: code ?? 1, stdout, stderr });
    });
  });
}
