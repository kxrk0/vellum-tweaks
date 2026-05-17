import { runPowerShell } from '../../core/powershell';
import { detectGpuVendor } from '../../system/gpu-vendor';
import { registryToggle } from '../helpers';
import type { TweakImplementation } from '../types';

/**
 * Timeout Detection & Recovery (TDR) lengthening. Default Windows TdrDelay is
 * 2 seconds — if the GPU doesn't respond to the kernel scheduler in that
 * window, dxgkrnl yanks the driver and resets it, killing whatever was
 * rendering. Heavy workloads (path-tracing, large ML compute, certain
 * unoptimized game shaders) legitimately exceed 2s on a single dispatch and
 * trigger spurious resets.
 *
 * 10 seconds is the standard recommendation for compute-heavy workflows. The
 * trade-off: if the driver ACTUALLY hangs (rare but possible during a real
 * crash), the system freezes for the full 10s before recovery instead of 2s.
 *
 * Limited to discrete NVIDIA/AMD because Intel iGPUs rarely hit TDR (they're
 * slower per-dispatch but Intel's driver heuristics are tuned for the default
 * 2s window). Setting it to 10s on Intel-only systems is mostly cosmetic.
 */
const KEY = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers';

const inner = registryToggle({
  id: 'hardware.gpu-tdr-tunable',
  category: 'hardware',
  name: 'GPU: TDR timeout 10s',
  description:
    "Windows GPU watchdog'unun (TDR) tetikleme süresini 2 saniyeden 10 saniyeye çıkarır. Compute/path-tracing yüklerinde sahte sürücü resetlerini durdurur.",
  risk: 'moderate',
  reversible: true,
  requiresRestart: true,
  applied: [
    { key: KEY, name: 'TdrDelay', type: 'REG_DWORD', data: 10 },
    { key: KEY, name: 'TdrDdiDelay', type: 'REG_DWORD', data: 10 }
  ],
  revert: [
    { key: KEY, name: 'TdrDelay', remove: true },
    { key: KEY, name: 'TdrDdiDelay', remove: true }
  ]
});

export const gpuTdrTunableTweak: TweakImplementation = {
  ...inner,
  isAvailable: async () => {
    const v = await detectGpuVendor();
    if (v === 'nvidia' || v === 'amd') return { available: true };
    return {
      available: false,
      reason:
        v === 'intel'
          ? 'Intel iGPU\'da TDR ayarlanmasının pratik faydası yok.'
          : 'Discrete NVIDIA veya AMD GPU gerekli.'
    };
  }
};

void runPowerShell;
