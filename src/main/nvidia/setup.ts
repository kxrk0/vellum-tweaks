import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { logger } from '../core/logger';
import { probeScalingState, type ScalingProbe } from './scaling';

/**
 * Auto-setup orchestrator for True Stretch.
 *
 * NVIDIA driver creates per-monitor `DisplaySettings\<EDID-hash>` subkeys
 * lazily — only after the user picks a scaling option in NVIDIA Control
 * Panel even once. The hash NVIDIA derives from the EDID block isn't
 * documented, so we can't synthesize subkeys ourselves. The next-best
 * thing: open NVCP for the user, then poll the registry; the moment the
 * driver materializes the keys, we know setup is done and True Stretch
 * is ready to apply.
 */

const NVCP_CANDIDATES = [
  // Modern installs.
  'C:\\Program Files\\NVIDIA Corporation\\Control Panel Client\\nvcplui.exe',
  'C:\\Program Files (x86)\\NVIDIA Corporation\\Control Panel Client\\nvcplui.exe'
];

async function findNvcp(): Promise<string | null> {
  for (const p of NVCP_CANDIDATES) {
    try {
      await fs.access(p);
      return p;
    } catch {
      /* try next */
    }
  }
  return null;
}

/**
 * Launch NVIDIA Control Panel. Detached + unref'd so closing Vellum
 * doesn't kill the user's NVCP window mid-setup.
 */
export async function openNvidiaControlPanel(): Promise<{
  ok: boolean;
  error?: string;
}> {
  const exe = await findNvcp();
  if (!exe) {
    return {
      ok: false,
      error:
        'NVIDIA Control Panel (nvcplui.exe) bulunamadı — Microsoft Store sürümü olabilir veya sürücü kurulumu eksik.'
    };
  }
  try {
    const child = spawn(exe, [], {
      detached: true,
      stdio: 'ignore',
      cwd: path.dirname(exe)
    });
    child.unref();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

interface ActivePoll {
  cancelled: boolean;
}

let active: ActivePoll | null = null;

/**
 * Poll the NVIDIA scaling registry until either DisplaySettings populates
 * (probe.kind === 'ok') or the timeout elapses. Returns the final probe
 * result so the renderer can decide whether to celebrate or warn.
 */
export async function waitForScalingReady(
  timeoutMs = 90_000,
  intervalMs = 2_000
): Promise<{ kind: 'ready'; probe: ScalingProbe } | { kind: 'timeout' } | { kind: 'cancelled' }> {
  if (active) {
    // Two parallel setups would race the registry and confuse each other.
    // The user shouldn't be able to trigger this normally; surface as cancel.
    active.cancelled = true;
    active = null;
  }
  const session: ActivePoll = { cancelled: false };
  active = session;

  const deadline = Date.now() + timeoutMs;
  try {
    while (Date.now() < deadline) {
      if (session.cancelled) return { kind: 'cancelled' };
      const probe = await probeScalingState();
      if (probe.kind === 'ok') {
        logger.info('True Stretch setup: registry populated, ready');
        return { kind: 'ready', probe };
      }
      await new Promise<void>((resolve) => setTimeout(resolve, intervalMs));
    }
    return { kind: 'timeout' };
  } finally {
    if (active === session) active = null;
  }
}

export function cancelScalingPoll(): void {
  if (active) {
    active.cancelled = true;
    active = null;
  }
}
