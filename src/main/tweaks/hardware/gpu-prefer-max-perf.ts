import { registryToggle } from '../helpers';

const NV_GLOBAL = 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\nvlddmkm\\Global\\NVTweak';

/**
 * NVIDIA: prefer maximum performance state. Stops the driver from down-
 * clocking the GPU during light workloads — keeps clock high, frame pacing
 * smooth at the cost of higher idle wattage.
 *
 * Falls back to no-op on AMD/Intel since the key just isn't read by their
 * drivers; we still write it because it's harmless on non-NV systems.
 */
export const gpuPreferMaxPerfTweak = registryToggle({
  id: 'hardware.gpu-prefer-max-perf',
  category: 'hardware',
  name: 'GPU: maksimum performans modu',
  description:
    'NVIDIA sürücüsünün GPU saatini düşük yük altında bile maksimumda tutmasını söyler. Frame pacing daha düz olur.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [{ key: NV_GLOBAL, name: 'PerfLevelSrc', type: 'REG_DWORD', data: 0x2222 }],
  revert: [{ key: NV_GLOBAL, name: 'PerfLevelSrc', remove: true }]
});
