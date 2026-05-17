import { runPowerShell } from '../core/powershell';
import { logger } from '../core/logger';

/**
 * GPU-vendor-independent True Stretch driver, built on Windows'
 * `SetDisplayConfig` Win32 API.
 *
 * Why this exists in addition to the NVIDIA registry path: NVIDIA's per-monitor
 * `DisplaySettings\<EDID-hash>` subkeys are created lazily by the driver, and
 * we can't synthesize the EDID hash. SetDisplayConfig works at the Windows
 * display stack layer, BELOW the vendor's registry — we just write
 * `DISPLAYCONFIG_SCALING_STRETCHED` (=3) into each active target path's
 * scaling field. Driver translates this to its native scaling mode (full-screen
 * stretch on NVIDIA, equivalent on AMD/Intel). No NVCP visit required.
 *
 * Snapshot/restore lives entirely in this module — we capture the original
 * scaling per (adapterId, targetId) pair before applying, and write back on
 * revert. The capture survives across processes by being serialized to disk
 * (caller's responsibility, like the registry path).
 */

export interface DispScalingEntry {
  adapterIdLow: number;
  adapterIdHigh: number;
  targetId: number;
  /** DISPLAYCONFIG_SCALING value: 1=identity, 2=centered, 3=stretched, etc. */
  scaling: number;
}

export interface DispScalingSnapshot {
  paths: DispScalingEntry[];
}

/**
 * P/Invoke wrapper compiled once per PS session via Add-Type. We cache the
 * compiled type by name so repeat calls in the same session reuse it.
 *
 * The mode-info array is opaque to us — we never read or modify modes, just
 * pass them through to SetDisplayConfig as captured. We size the struct
 * manually (sizeof DISPLAYCONFIG_MODE_INFO = 80) because the union field
 * makes a full C# definition painful and unnecessary for our pass-through
 * use case.
 */
const PINVOKE = `
if (-not ('VellumDispCfg' -as [type])) {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class VellumDispCfg {
  public const uint QDC_ONLY_ACTIVE_PATHS = 2;
  public const uint SDC_APPLY = 0x80;
  public const uint SDC_USE_SUPPLIED_DISPLAY_CONFIG = 0x20;
  public const uint SDC_ALLOW_CHANGES = 0x400;
  public const uint SDC_NO_OPTIMIZATION = 0x100;

  public const uint DISPLAYCONFIG_PATH_ACTIVE = 0x1;

  [StructLayout(LayoutKind.Sequential)]
  public struct LUID {
    public uint LowPart;
    public int  HighPart;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct DISPLAYCONFIG_RATIONAL {
    public uint Numerator;
    public uint Denominator;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct DISPLAYCONFIG_PATH_SOURCE_INFO {
    public LUID adapterId;
    public uint id;
    public uint modeInfoIdx;
    public uint statusFlags;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct DISPLAYCONFIG_PATH_TARGET_INFO {
    public LUID adapterId;
    public uint id;
    public uint modeInfoIdx;
    public uint outputTechnology;
    public uint rotation;
    public uint scaling;
    public DISPLAYCONFIG_RATIONAL refreshRate;
    public uint scanLineOrdering;
    public int  targetAvailable;
    public uint statusFlags;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct DISPLAYCONFIG_PATH_INFO {
    public DISPLAYCONFIG_PATH_SOURCE_INFO sourceInfo;
    public DISPLAYCONFIG_PATH_TARGET_INFO targetInfo;
    public uint flags;
  }

  // Opaque mode-info row. Sizeof DISPLAYCONFIG_MODE_INFO is 80 bytes.
  [StructLayout(LayoutKind.Sequential, Size = 80)]
  public struct MODE_INFO_BLOB { }

  [DllImport("user32.dll")]
  public static extern int GetDisplayConfigBufferSizes(
    uint flags, out uint numPathArrayElements, out uint numModeInfoArrayElements);

  [DllImport("user32.dll")]
  public static extern int QueryDisplayConfig(
    uint flags,
    ref uint numPathArrayElements,
    [Out] DISPLAYCONFIG_PATH_INFO[] pathArray,
    ref uint numModeInfoArrayElements,
    [Out] MODE_INFO_BLOB[] modeInfoArray,
    IntPtr currentTopologyId);

  [DllImport("user32.dll")]
  public static extern int SetDisplayConfig(
    uint numPathArrayElements,
    [In] DISPLAYCONFIG_PATH_INFO[] pathArray,
    uint numModeInfoArrayElements,
    [In] MODE_INFO_BLOB[] modeInfoArray,
    uint flags);
}
"@
}
`.trim();

interface SnapshotJsonEntry {
  adapterLow: number;
  adapterHigh: number;
  targetId: number;
  scaling: number;
}

/**
 * Capture current DISPLAYCONFIG_SCALING for every active display path.
 * Returns null on API failure so the caller can fall back rather than
 * apply unrevertable state.
 */
export async function snapshotDispScaling(): Promise<DispScalingSnapshot | null> {
  const ps = `
    ${PINVOKE}
    [uint32]$pc = 0; [uint32]$mc = 0
    $r = [VellumDispCfg]::GetDisplayConfigBufferSizes(
      [VellumDispCfg]::QDC_ONLY_ACTIVE_PATHS, [ref]$pc, [ref]$mc)
    if ($r -ne 0) { "ERR-SIZE $r"; return }
    $paths = New-Object 'VellumDispCfg+DISPLAYCONFIG_PATH_INFO[]' $pc
    $modes = New-Object 'VellumDispCfg+MODE_INFO_BLOB[]' $mc
    $r = [VellumDispCfg]::QueryDisplayConfig(
      [VellumDispCfg]::QDC_ONLY_ACTIVE_PATHS,
      [ref]$pc, $paths, [ref]$mc, $modes, [IntPtr]::Zero)
    if ($r -ne 0) { "ERR-QUERY $r"; return }
    $out = @()
    for ($i = 0; $i -lt $pc; $i++) {
      $p = $paths[$i]
      if (($p.flags -band [VellumDispCfg]::DISPLAYCONFIG_PATH_ACTIVE) -ne 0) {
        $out += [pscustomobject]@{
          adapterLow  = [int64]$p.targetInfo.adapterId.LowPart
          adapterHigh = [int]$p.targetInfo.adapterId.HighPart
          targetId    = [int64]$p.targetInfo.id
          scaling     = [int]$p.targetInfo.scaling
        }
      }
    }
    "JSON " + (ConvertTo-Json $out -Compress -Depth 4)
  `;
  const r = await runPowerShell(ps, { timeoutMs: 12_000 });
  if (!r.ok) {
    logger.warn('dispconfig snapshot failed:', r.stderr);
    return null;
  }
  const text = r.stdout.trim();
  if (!text.startsWith('JSON ')) {
    logger.warn('dispconfig snapshot unexpected output:', text);
    return null;
  }
  try {
    const json = text.slice(5);
    const raw = JSON.parse(json);
    const arr: SnapshotJsonEntry[] = Array.isArray(raw) ? raw : [raw];
    return {
      paths: arr.map((e) => ({
        adapterIdLow: e.adapterLow,
        adapterIdHigh: e.adapterHigh,
        targetId: e.targetId,
        scaling: e.scaling
      }))
    };
  } catch (err) {
    logger.warn('dispconfig snapshot parse:', err);
    return null;
  }
}

/**
 * Apply DISPLAYCONFIG_SCALING_STRETCHED (=3) to the PRIMARY display only.
 *
 * On multi-monitor setups, applying stretched scaling to every active path
 * would change a secondary 16:9 display the user never asked about (and
 * usually doesn't game on). The primary display is identified by its source
 * mode having position (0,0) — that's Windows' canonical definition of
 * primary, the one games default to. We walk the opaque mode-info array,
 * read each entry's `infoType` (offset 0), and for every SOURCE mode
 * (infoType=1) read its `position` from the union. The source whose
 * (adapterId, id) matches a path's sourceInfo and whose position is (0,0)
 * is primary; we flip scaling on that path only.
 *
 * Fallback if no source at (0,0) is found (extremely unusual): apply to all
 * active paths, matching the pre-fix behavior. The snapshot has every active
 * path either way, so revert is symmetric.
 *
 * Returns the count of paths that received the new value.
 */
export async function applyDispStretched(): Promise<{
  ok: boolean;
  affected: number;
  error?: string;
}> {
  const ps = `
    ${PINVOKE}
    [uint32]$pc = 0; [uint32]$mc = 0
    $r = [VellumDispCfg]::GetDisplayConfigBufferSizes(
      [VellumDispCfg]::QDC_ONLY_ACTIVE_PATHS, [ref]$pc, [ref]$mc)
    if ($r -ne 0) { "ERR-SIZE $r"; return }
    $paths = New-Object 'VellumDispCfg+DISPLAYCONFIG_PATH_INFO[]' $pc
    $modes = New-Object 'VellumDispCfg+MODE_INFO_BLOB[]' $mc
    $r = [VellumDispCfg]::QueryDisplayConfig(
      [VellumDispCfg]::QDC_ONLY_ACTIVE_PATHS,
      [ref]$pc, $paths, [ref]$mc, $modes, [IntPtr]::Zero)
    if ($r -ne 0) { "ERR-QUERY $r"; return }

    # Walk modes and find the SOURCE mode at desktop position (0,0).
    # MODE_INFO layout: infoType(uint32@0) id(uint32@4) adapterId(LUID@8: low@8,high@12)
    # union@16. For source mode (infoType=1) the union is DISPLAYCONFIG_SOURCE_MODE:
    # width(uint32@16) height(uint32@20) pixelFormat(uint32@24) position(POINTL: x@28,y@32).
    $primaryAdapterLow = $null; $primaryAdapterHigh = $null; $primarySourceId = $null
    if ($mc -gt 0) {
      $gch = [System.Runtime.InteropServices.GCHandle]::Alloc($modes, [System.Runtime.InteropServices.GCHandleType]::Pinned)
      try {
        $base = $gch.AddrOfPinnedObject()
        for ($j = 0; $j -lt $mc; $j++) {
          $ep = [IntPtr]::Add($base, $j * 80)
          $infoType = [System.Runtime.InteropServices.Marshal]::ReadInt32($ep, 0)
          if ($infoType -eq 1) {
            $px = [System.Runtime.InteropServices.Marshal]::ReadInt32($ep, 28)
            $py = [System.Runtime.InteropServices.Marshal]::ReadInt32($ep, 32)
            if ($px -eq 0 -and $py -eq 0) {
              $primarySourceId    = [System.Runtime.InteropServices.Marshal]::ReadInt32($ep, 4)
              $primaryAdapterLow  = [System.Runtime.InteropServices.Marshal]::ReadInt32($ep, 8)
              $primaryAdapterHigh = [System.Runtime.InteropServices.Marshal]::ReadInt32($ep, 12)
              break
            }
          }
        }
      } finally { $gch.Free() }
    }

    $count = 0
    for ($i = 0; $i -lt $pc; $i++) {
      $p = $paths[$i]
      if (($p.flags -band [VellumDispCfg]::DISPLAYCONFIG_PATH_ACTIVE) -eq 0) { continue }
      $isPrimary = $false
      if ($null -ne $primarySourceId) {
        if (($p.sourceInfo.adapterId.LowPart -eq $primaryAdapterLow) -and ($p.sourceInfo.adapterId.HighPart -eq $primaryAdapterHigh) -and ($p.sourceInfo.id -eq $primarySourceId)) {
          $isPrimary = $true
        }
      } else {
        # No source at (0,0) detected — fall back to applying to all actives.
        $isPrimary = $true
      }
      if ($isPrimary) {
        $t = $p.targetInfo
        $t.scaling = 3
        $p.targetInfo = $t
        $paths[$i] = $p
        $count++
      }
    }
    $flags = [VellumDispCfg]::SDC_APPLY -bor [VellumDispCfg]::SDC_USE_SUPPLIED_DISPLAY_CONFIG -bor [VellumDispCfg]::SDC_ALLOW_CHANGES
    $r = [VellumDispCfg]::SetDisplayConfig($pc, $paths, $mc, $modes, $flags)
    if ($r -eq 0) { "OK $count" } else { "ERR-SET $r" }
  `;
  const r = await runPowerShell(ps, { timeoutMs: 12_000 });
  if (!r.ok) {
    return { ok: false, affected: 0, error: r.stderr || r.stdout };
  }
  const text = r.stdout.trim();
  const m = text.match(/^OK\s+(\d+)$/);
  if (m) {
    const n = Number(m[1]);
    if (n === 0) {
      logger.warn('dispconfig apply: 0 active paths reported');
    }
    return { ok: true, affected: n };
  }
  return { ok: false, affected: 0, error: text };
}

/**
 * Write each saved scaling back to its (adapterId, targetId) pair.
 * Returns how many paths were restored vs. silently skipped (target no
 * longer present, e.g. user unplugged a monitor mid-session).
 */
export async function restoreDispScaling(
  snapshot: DispScalingSnapshot
): Promise<{ ok: boolean; restored: number; failed: number; error?: string }> {
  if (snapshot.paths.length === 0) {
    return { ok: true, restored: 0, failed: 0 };
  }
  // Pass the snapshot in as a JSON literal — PS parses it back into a
  // hashtable list. Each entry is matched against current paths by
  // (adapterId, targetId), which is the stable identity for a display.
  const targetsJson = JSON.stringify(
    snapshot.paths.map((p) => ({
      al: p.adapterIdLow,
      ah: p.adapterIdHigh,
      ti: p.targetId,
      sc: p.scaling
    }))
  );
  // Single-quote the JSON so PS treats it as a literal string.
  const escaped = targetsJson.replace(/'/g, "''");
  const ps = `
    ${PINVOKE}
    $targets = '${escaped}' | ConvertFrom-Json
    [uint32]$pc = 0; [uint32]$mc = 0
    $r = [VellumDispCfg]::GetDisplayConfigBufferSizes(
      [VellumDispCfg]::QDC_ONLY_ACTIVE_PATHS, [ref]$pc, [ref]$mc)
    if ($r -ne 0) { "ERR-SIZE $r"; return }
    $paths = New-Object 'VellumDispCfg+DISPLAYCONFIG_PATH_INFO[]' $pc
    $modes = New-Object 'VellumDispCfg+MODE_INFO_BLOB[]' $mc
    $r = [VellumDispCfg]::QueryDisplayConfig(
      [VellumDispCfg]::QDC_ONLY_ACTIVE_PATHS,
      [ref]$pc, $paths, [ref]$mc, $modes, [IntPtr]::Zero)
    if ($r -ne 0) { "ERR-QUERY $r"; return }
    $restored = 0; $failed = 0
    foreach ($entry in $targets) {
      $matched = $false
      for ($i = 0; $i -lt $pc; $i++) {
        $p = $paths[$i]
        if (($p.flags -band [VellumDispCfg]::DISPLAYCONFIG_PATH_ACTIVE) -eq 0) { continue }
        if ($p.targetInfo.adapterId.LowPart -ne $entry.al) { continue }
        if ($p.targetInfo.adapterId.HighPart -ne $entry.ah) { continue }
        if ($p.targetInfo.id -ne $entry.ti) { continue }
        $t = $p.targetInfo
        $t.scaling = [uint32]$entry.sc
        $p.targetInfo = $t
        $paths[$i] = $p
        $matched = $true
        break
      }
      if ($matched) { $restored++ } else { $failed++ }
    }
    $flags = [VellumDispCfg]::SDC_APPLY -bor [VellumDispCfg]::SDC_USE_SUPPLIED_DISPLAY_CONFIG -bor [VellumDispCfg]::SDC_ALLOW_CHANGES
    $r = [VellumDispCfg]::SetDisplayConfig($pc, $paths, $mc, $modes, $flags)
    if ($r -eq 0) { "OK $restored $failed" } else { "ERR-SET $r" }
  `;
  const r = await runPowerShell(ps, { timeoutMs: 12_000 });
  if (!r.ok) {
    return {
      ok: false,
      restored: 0,
      failed: snapshot.paths.length,
      error: r.stderr || r.stdout
    };
  }
  const text = r.stdout.trim();
  const m = text.match(/^OK\s+(\d+)\s+(\d+)$/);
  if (m) {
    const restored = Number(m[1]);
    const failed = Number(m[2]);
    if (failed > 0) {
      logger.warn(
        `dispconfig restore: ${restored} restored, ${failed} skipped (display likely unplugged).`
      );
    }
    return { ok: true, restored, failed };
  }
  return {
    ok: false,
    restored: 0,
    failed: snapshot.paths.length,
    error: text
  };
}
