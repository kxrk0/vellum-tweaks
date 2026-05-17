import { registryToggle } from '../helpers';

const PRERENDER = 'HKLM\\SOFTWARE\\Microsoft\\DirectX\\UserGpuPreferences';

/**
 * Force pre-rendered frames queue depth = 1 system-wide via the DirectX
 * user-preferences key. Reduces input latency at the cost of a tiny bit
 * of throughput when the GPU is fully saturated.
 */
export const gpuDisableHdcpTweak = registryToggle({
  id: 'hardware.gpu-prerender-limit',
  category: 'hardware',
  name: 'GPU: pre-render queue limit',
  description:
    'DirectX pre-rendered frames kuyruğunu 1\'e sabitler. Render gecikmesini kısaltır, NVIDIA Reflex/AMD Anti-Lag\'in yapısı.',
  risk: 'moderate',
  reversible: true,
  requiresRestart: false,
  applied: [
    {
      key: PRERENDER,
      name: 'DirectXUserGlobalSettings',
      type: 'REG_SZ',
      data: 'SwapEffectUpgradeEnable=1;VRROptimizeEnable=1;'
    }
  ],
  revert: [
    { key: PRERENDER, name: 'DirectXUserGlobalSettings', remove: true }
  ]
});
