import { runPowerShell } from '../../core/powershell';
import { detectGpuVendor } from '../../system/gpu-vendor';
import type { TweakImplementation } from '../types';

/**
 * Disable PCIe Active State Power Management (ASPM) on the active power plan.
 * ASPM lets the CPU drop the PCIe link to L0s/L1 idle states when no
 * traffic is flowing — saves a fraction of a watt but adds 1-50µs of
 * wake-up latency every time the dGPU needs to be reached. For a desktop
 * gamer that latency is pure cost.
 *
 * Implemented via powercfg's PCIEXPRESS subgroup (ASPM setting GUID
 * ee12f906-d277-404b-b6da-e5fa1a576df5). Index 0 = Off, 1 = Moderate, 2 = Max.
 * We write to both AC and DC profiles of the active plan.
 *
 * Limited to NVIDIA/AMD because that's where this matters — gaming on a
 * dGPU. Intel iGPU systems share memory with CPU and ASPM impact is
 * negligible.
 */
const ASPM_SUBGROUP = 'SUB_PCIEXPRESS';
const ASPM_SETTING = 'ASPM';

async function setAspm(value: 0 | 2): Promise<{ ok: boolean; error?: string }> {
  // 0 = Off, 1 = Moderate, 2 = Maximum savings (default on most laptop plans)
  const ps = `
    powercfg /setacvalueindex SCHEME_CURRENT ${ASPM_SUBGROUP} ${ASPM_SETTING} ${value}
    if ($LASTEXITCODE -ne 0) { 'ERR-AC'; return }
    powercfg /setdcvalueindex SCHEME_CURRENT ${ASPM_SUBGROUP} ${ASPM_SETTING} ${value}
    if ($LASTEXITCODE -ne 0) { 'ERR-DC'; return }
    powercfg /setactive SCHEME_CURRENT
    'OK'
  `;
  const r = await runPowerShell(ps, { timeoutMs: 12_000 });
  if (!r.ok) return { ok: false, error: r.stderr || r.stdout };
  if (!r.stdout.includes('OK')) return { ok: false, error: r.stdout };
  return { ok: true };
}

async function readAspm(): Promise<number | null> {
  // Query the AC value index from the active scheme.
  const ps = `
    $out = powercfg /query SCHEME_CURRENT ${ASPM_SUBGROUP} ${ASPM_SETTING}
    # The AC index line looks like: "Current AC Power Setting Index: 0x00000000"
    $line = $out | Where-Object { $_ -match 'Current AC Power Setting Index' } | Select-Object -First 1
    if (-not $line) { 'NONE'; return }
    if ($line -match '0x([0-9a-fA-F]+)') { [Convert]::ToInt32($matches[1], 16) } else { 'NONE' }
  `;
  const r = await runPowerShell(ps, { timeoutMs: 8_000 });
  if (!r.ok) return null;
  const v = r.stdout.trim();
  if (v === 'NONE' || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export const gpuPcieAspmOffTweak: TweakImplementation = {
  id: 'hardware.gpu-pcie-aspm-off',
  category: 'hardware',
  name: 'GPU: PCIe ASPM kapalı',
  description:
    'Aktif güç planında PCIe ASPM (link power saving) kapatılır. dGPU\'ya her erişimde 1-50µs uyandırma gecikmesini siler.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  apply: async () => {
    const r = await setAspm(0);
    return r.ok
      ? { ok: true, message: 'PCIe ASPM aktif planda Off olarak ayarlandı.' }
      : { ok: false, message: 'powercfg yazılamadı', details: r.error };
  },
  revert: async () => {
    // Restore default = 2 (Maximum savings) — that's Windows' factory default.
    const r = await setAspm(2);
    return r.ok
      ? { ok: true, message: 'PCIe ASPM Maximum Savings\'e (varsayılan) geri alındı.' }
      : { ok: false, message: 'powercfg yazılamadı', details: r.error };
  },
  check: async () => {
    const v = await readAspm();
    return v === 0;
  },
  isAvailable: async () => {
    const v = await detectGpuVendor();
    if (v === 'nvidia' || v === 'amd') return { available: true };
    return {
      available: false,
      reason:
        v === 'intel'
          ? 'Intel iGPU PCIe link\'ten beslenmiyor — ASPM\'in etkisi yok.'
          : 'Discrete NVIDIA veya AMD GPU gerekli.'
    };
  }
};
