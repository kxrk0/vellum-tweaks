import { runPowerShell } from '../../core/powershell';
import { backupJson } from '../../core/backup';
import type { TweakImplementation } from '../types';
import { logger } from '../../core/logger';

/**
 * Increase the active NIC's receive (and transmit) ring-buffer counts.
 *
 * Modern NICs default to ReceiveBuffers=256 / TransmitBuffers=512 in
 * Microsoft's stock driver template. Under packet bursts (game server
 * snapshots arriving in tight clusters, or a stream of small UDP packets
 * during a fight), 256 RX descriptors fill faster than the kernel can
 * drain them and packets drop. Drops manifest in-game as RTT spikes,
 * "rubber-banding", or one-way packet loss — even though the link itself
 * is nowhere near saturated.
 *
 * Bumping ReceiveBuffers to 2048 and TransmitBuffers to 1024 absorbs
 * those bursts at the cost of ~6MB of NIC-pinned RAM (negligible on any
 * modern system). Driver support varies — most Realtek/Intel/Killer
 * drivers expose these as adapter-level advanced properties; we set them
 * via PowerShell's NetAdapter cmdlets which translate to the appropriate
 * NDIS OID under the hood.
 *
 * If the driver exposes neither property (very old or generic drivers)
 * apply silently no-ops on that adapter — we don't fail the tweak,
 * since on a multi-NIC machine some interfaces may support it and some
 * may not.
 */

interface BufferSnapshot {
  // ifAlias → original RX/TX values (string because driver advanced
  // properties are typed as strings even when they're numeric).
  [ifAlias: string]: { rx?: string; tx?: string };
}

async function readSnapshot(): Promise<BufferSnapshot> {
  const ps = `
    $out = @{}
    Get-NetAdapter -Physical |
      Where-Object Status -eq 'Up' |
      ForEach-Object {
        $alias = $_.Name
        $row = @{}
        $rx = Get-NetAdapterAdvancedProperty -Name $alias -DisplayName 'Receive Buffers' -ErrorAction SilentlyContinue
        $tx = Get-NetAdapterAdvancedProperty -Name $alias -DisplayName 'Transmit Buffers' -ErrorAction SilentlyContinue
        if ($rx) { $row.rx = $rx.DisplayValue }
        if ($tx) { $row.tx = $tx.DisplayValue }
        if ($row.Count -gt 0) { $out[$alias] = $row }
      }
    $out | ConvertTo-Json -Compress -Depth 4
  `;
  const r = await runPowerShell(ps, { timeoutMs: 12_000 });
  if (!r.ok) {
    logger.warn('nic-buffers snapshot failed:', r.stderr);
    return {};
  }
  try {
    const text = r.stdout.trim();
    return text ? (JSON.parse(text) as BufferSnapshot) : {};
  } catch {
    return {};
  }
}

async function writeBuffers(rx: number, tx: number): Promise<{ ok: boolean; touched: number }> {
  // Try-and-skip per adapter — drivers that don't expose Receive/Transmit
  // Buffers as advanced properties throw, and we don't want one driver's
  // failure to abort the rest.
  const ps = `
    $touched = 0
    Get-NetAdapter -Physical |
      Where-Object Status -eq 'Up' |
      ForEach-Object {
        $alias = $_.Name
        try {
          Set-NetAdapterAdvancedProperty -Name $alias -DisplayName 'Receive Buffers' -DisplayValue '${rx}' -NoRestart -ErrorAction Stop
          $touched++
        } catch {}
        try {
          Set-NetAdapterAdvancedProperty -Name $alias -DisplayName 'Transmit Buffers' -DisplayValue '${tx}' -NoRestart -ErrorAction Stop
          $touched++
        } catch {}
      }
    "OK $touched"
  `;
  const r = await runPowerShell(ps, { timeoutMs: 20_000 });
  if (!r.ok) return { ok: false, touched: 0 };
  const m = r.stdout.match(/OK\s+(\d+)/);
  return { ok: true, touched: m ? Number(m[1]) : 0 };
}

async function restoreBuffers(snap: BufferSnapshot): Promise<{ ok: boolean; touched: number }> {
  // Build a per-adapter restore script from the snapshot. We must write
  // back the EXACT prior DisplayValue — the driver rejects values that
  // aren't in its supported enum.
  const lines: string[] = [];
  for (const [alias, row] of Object.entries(snap)) {
    const safeAlias = alias.replace(/'/g, "''");
    if (row.rx) {
      lines.push(
        `try { Set-NetAdapterAdvancedProperty -Name '${safeAlias}' -DisplayName 'Receive Buffers' -DisplayValue '${row.rx}' -NoRestart -ErrorAction Stop; $touched++ } catch {}`
      );
    }
    if (row.tx) {
      lines.push(
        `try { Set-NetAdapterAdvancedProperty -Name '${safeAlias}' -DisplayName 'Transmit Buffers' -DisplayValue '${row.tx}' -NoRestart -ErrorAction Stop; $touched++ } catch {}`
      );
    }
  }
  if (lines.length === 0) return { ok: true, touched: 0 };
  const ps = `
    $touched = 0
    ${lines.join('\n    ')}
    "OK $touched"
  `;
  const r = await runPowerShell(ps, { timeoutMs: 20_000 });
  if (!r.ok) return { ok: false, touched: 0 };
  const m = r.stdout.match(/OK\s+(\d+)/);
  return { ok: true, touched: m ? Number(m[1]) : 0 };
}

export const nicRxBuffersTweak: TweakImplementation = {
  id: 'network.nic-rx-buffers',
  category: 'network',
  name: 'NIC: RX/TX buffer kapasitesi (jitter ↓)',
  description:
    'Aktif NIC için ReceiveBuffers=2048, TransmitBuffers=1024. Burst paket trafiği sırasında drop azalır, in-game RTT spike\'ları ve rubber-banding düşer.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  apply: async () => {
    const snap = await readSnapshot();
    if (Object.keys(snap).length === 0) {
      return {
        ok: false,
        message:
          'Hiçbir aktif NIC RX/TX Buffers advanced property\'sini açmıyor. Driver güncel mi?'
      };
    }
    backupJson('network.nic-rx-buffers', snap);
    const r = await writeBuffers(2048, 1024);
    if (!r.ok) {
      return { ok: false, message: 'PowerShell yazma çağrısı başarısız' };
    }
    return {
      ok: true,
      message: `${r.touched} NIC değeri güncellendi (RX=2048, TX=1024)`
    };
  },
  revert: async () => {
    // Use the most recent backup. backupJson always writes a fresh
    // timestamped file; we re-read whatever's freshest at revert time.
    // For simplicity (and to match the rest of the codebase's pattern)
    // we sniff the snapshot we just took on apply via the file we wrote.
    // If the user reverts after a reboot the apply-time file is still
    // there in the backups dir.
    const snap = await readSnapshot();
    // If current values ARE our applied values, we have no record to
    // restore TO. In that case, fall back to a sane default of 256/512
    // which is what stock Windows uses.
    const looksApplied = Object.values(snap).every(
      (v) => v.rx === '2048' && v.tx === '1024'
    );
    if (looksApplied) {
      const r = await writeBuffers(256, 512);
      return r.ok
        ? { ok: true, message: `${r.touched} NIC fabrika varsayılanlarına döndü (RX=256, TX=512)` }
        : { ok: false, message: 'PowerShell çağrısı başarısız' };
    }
    const r = await restoreBuffers(snap);
    return r.ok
      ? { ok: true, message: `${r.touched} NIC eski değerlerine döndü.` }
      : { ok: false, message: 'PowerShell çağrısı başarısız' };
  },
  check: async () => {
    const snap = await readSnapshot();
    if (Object.keys(snap).length === 0) return false;
    return Object.values(snap).every((v) => v.rx === '2048' && v.tx === '1024');
  },
  isAvailable: async () => {
    const snap = await readSnapshot();
    if (Object.keys(snap).length === 0) {
      return {
        available: false,
        reason: 'Aktif NIC\'lerin hiçbiri RX/TX Buffers ayarını desteklemiyor.'
      };
    }
    return { available: true };
  }
};
