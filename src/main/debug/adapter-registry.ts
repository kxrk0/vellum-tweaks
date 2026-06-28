/**
 * adapter-registry.ts — known debug adapters for Node.js and Python.
 *
 * Detection strategy:
 *   Node: look for vscode-js-debug's `js-debug-dap` binary on PATH / common
 *         install locations. Falls back to a guidance string if absent.
 *   Python: look for `debugpy` importable from the Python on PATH.
 *
 * We never auto-install adapters — callers get an install hint to surface in UI.
 */

import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { LaunchConfig } from '@shared/types';

export interface AdapterInfo {
  command: string;
  args: string[];
  /** True if the adapter is available and can be launched. */
  available: boolean;
  /** Human-readable installation command / hint when !available. */
  installHint?: string;
}

// Cache to avoid repeated which/python calls during a session.
const cache = new Map<string, AdapterInfo>();

// ── Node.js (vscode-js-debug) ─────────────────────────────────────────────────

function resolveNodeAdapter(): AdapterInfo {
  const cached = cache.get('node');
  if (cached) return cached;

  // Common install paths for vscode-js-debug distributed adapter.
  const candidates: string[] = [];

  // If npm global bin path is resolvable, look there.
  try {
    const npmPrefix = execFileSync('npm', ['root', '-g'], {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true,
    }).trim();
    candidates.push(
      path.join(npmPrefix, '@vscode', 'js-debug', 'src', 'dapDebugServer.js'),
      path.join(npmPrefix, 'js-debug-dap', 'src', 'dapDebugServer.js')
    );
  } catch {
    // npm not available — skip.
  }

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      const info: AdapterInfo = {
        command: process.execPath, // node binary
        args: [candidate, '0'],  // port 0 = stdio mode for many adapters
        available: true,
      };
      cache.set('node', info);
      return info;
    }
  }

  const info: AdapterInfo = {
    command: '',
    args: [],
    available: false,
    installHint: 'npm install -g @vscode/js-debug',
  };
  cache.set('node', info);
  return info;
}

// ── Python (debugpy) ─────────────────────────────────────────────────────────

function resolvePythonBinary(): string {
  for (const bin of ['python3', 'python', 'python3.exe', 'python.exe']) {
    try {
      execFileSync(bin, ['--version'], {
        encoding: 'utf8',
        timeout: 3000,
        windowsHide: true,
      });
      return bin;
    } catch {
      // not on PATH — try next
    }
  }
  return 'python3'; // best guess; will fail on spawn with a clear error
}

function resolvePythonAdapter(): AdapterInfo {
  const cached = cache.get('python');
  if (cached) return cached;

  const pythonBin = resolvePythonBinary();

  // Check if debugpy is importable.
  let debugpyAvailable = false;
  try {
    execFileSync(
      pythonBin,
      ['-c', 'import debugpy; print(debugpy.__version__)'],
      { encoding: 'utf8', timeout: 5000, windowsHide: true }
    );
    debugpyAvailable = true;
  } catch {
    // not installed
  }

  const info: AdapterInfo = debugpyAvailable
    ? {
        command: pythonBin,
        args: ['-m', 'debugpy.adapter'],
        available: true,
      }
    : {
        command: '',
        args: [],
        available: false,
        installHint: 'pip install debugpy',
      };

  cache.set('python', info);
  return info;
}

// ── Public API ────────────────────────────────────────────────────────────────

export function resolveAdapter(config: LaunchConfig): AdapterInfo {
  // Custom adapter binary wins.
  if (config.adapter) {
    return {
      command: config.adapter,
      args: config.adapterArgs ?? [],
      available: fs.existsSync(config.adapter),
      installHint: config.adapter,
    };
  }

  if (config.type === 'node') return resolveNodeAdapter();
  if (config.type === 'python') return resolvePythonAdapter();

  return {
    command: '',
    args: [],
    available: false,
    installHint: 'Set adapter path in launch config',
  };
}

/** Invalidate the adapter detection cache (useful after user installs an adapter). */
export function clearAdapterCache(): void {
  cache.clear();
}
