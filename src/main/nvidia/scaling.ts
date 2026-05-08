import { runPowerShell } from '../core/powershell';
import { logger } from '../core/logger';

/**
 * Per-monitor scaling values captured before we override them. The map
 * key is the registry subkey name under
 *   HKLM\SYSTEM\CurrentControlSet\Services\nvlddmkm\State\DisplaySettings
 * and the value pair is whatever the driver had set — null if the value
 * was not present and should be removed on revert (rather than restored
 * to a default).
 */
export interface ScalingSnapshot {
  monitors: Record<
    string,
    { Scaling: number | null; ScalingMode: number | null }
  >;
}

const NVLDDMKM_STATE =
  "HKLM:\\SYSTEM\\CurrentControlSet\\Services\\nvlddmkm\\State\\DisplaySettings";

/**
 * Read the current scaling values for every NVIDIA-attached display.
 * Returns an empty `monitors` map if the path doesn't exist (no NVIDIA
 * driver, or driver path changed) — callers must treat that as "skip".
 */
export async function readScalingSnapshot(): Promise<ScalingSnapshot> {
  const ps = `
    $base = '${NVLDDMKM_STATE}'
    if (-not (Test-Path $base)) { '{}' ; return }
    $out = @{}
    Get-ChildItem $base -ErrorAction SilentlyContinue | ForEach-Object {
      $p = Get-ItemProperty -Path $_.PSPath -ErrorAction SilentlyContinue
      $entry = @{
        Scaling     = if ($null -ne $p.Scaling)     { [int]$p.Scaling }     else { $null }
        ScalingMode = if ($null -ne $p.ScalingMode) { [int]$p.ScalingMode } else { $null }
      }
      $out[$_.PSChildName] = $entry
    }
    $out | ConvertTo-Json -Compress -Depth 4
  `;
  const r = await runPowerShell(ps, { timeoutMs: 10_000 });
  if (!r.ok) {
    logger.warn('NVIDIA scaling snapshot read failed:', r.stderr);
    return { monitors: {} };
  }
  const text = r.stdout.trim();
  if (!text || text === '{}') return { monitors: {} };
  try {
    const parsed = JSON.parse(text) as Record<
      string,
      { Scaling: number | null; ScalingMode: number | null }
    >;
    return { monitors: parsed };
  } catch (err) {
    logger.warn('NVIDIA scaling snapshot parse failed:', err);
    return { monitors: {} };
  }
}

/**
 * Write Scaling=2 (Full-Screen) + ScalingMode=1 (GPU) to every monitor
 * subkey that currently exists. Returns the count of monitors written
 * for log/UI purposes.
 */
export async function applyFullScreenScaling(): Promise<{
  ok: boolean;
  affected: number;
  error?: string;
}> {
  const ps = `
    $base = '${NVLDDMKM_STATE}'
    if (-not (Test-Path $base)) { 'OK 0' ; return }
    $count = 0
    Get-ChildItem $base -ErrorAction SilentlyContinue | ForEach-Object {
      try {
        Set-ItemProperty -Path $_.PSPath -Name 'Scaling'     -Type DWord -Value 2 -ErrorAction Stop
        Set-ItemProperty -Path $_.PSPath -Name 'ScalingMode' -Type DWord -Value 1 -ErrorAction Stop
        $count++
      } catch {}
    }
    "OK $count"
  `;
  const r = await runPowerShell(ps, { timeoutMs: 10_000 });
  if (!r.ok) {
    return { ok: false, affected: 0, error: r.stderr || r.stdout };
  }
  const m = r.stdout.match(/OK\s+(\d+)/);
  const n = m ? Number(m[1]) : 0;
  return { ok: true, affected: n };
}

/**
 * Restore each monitor's Scaling + ScalingMode to the snapshotted value.
 * If the snapshot recorded a value of `null`, the override is removed
 * rather than written so the registry returns to its pre-Vellum state.
 */
export async function restoreScaling(
  snapshot: ScalingSnapshot
): Promise<{ ok: boolean; error?: string }> {
  const entries = Object.entries(snapshot.monitors);
  if (entries.length === 0) return { ok: true };

  // Build a sequence of Set/Remove operations as a single PowerShell call.
  const ops: string[] = [];
  for (const [child, vals] of entries) {
    const path = `'${NVLDDMKM_STATE}\\${child}'`;
    if (vals.Scaling === null) {
      ops.push(
        `try { Remove-ItemProperty -Path ${path} -Name 'Scaling' -ErrorAction SilentlyContinue } catch {}`
      );
    } else {
      ops.push(
        `try { Set-ItemProperty -Path ${path} -Name 'Scaling' -Type DWord -Value ${vals.Scaling} -ErrorAction Stop } catch {}`
      );
    }
    if (vals.ScalingMode === null) {
      ops.push(
        `try { Remove-ItemProperty -Path ${path} -Name 'ScalingMode' -ErrorAction SilentlyContinue } catch {}`
      );
    } else {
      ops.push(
        `try { Set-ItemProperty -Path ${path} -Name 'ScalingMode' -Type DWord -Value ${vals.ScalingMode} -ErrorAction Stop } catch {}`
      );
    }
  }
  const ps = ops.join('\n') + "\n'OK'";
  const r = await runPowerShell(ps, { timeoutMs: 10_000 });
  if (!r.ok) {
    return { ok: false, error: r.stderr || r.stdout };
  }
  return { ok: true };
}
