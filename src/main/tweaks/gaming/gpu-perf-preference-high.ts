import { registryToggle } from '../helpers';

const DXGI_PREFS = 'HKCU\\Software\\Microsoft\\DirectX\\UserGpuPreferences';

/**
 * Make Win11's DirectX user GPU preference default to "High Performance"
 * for any application that hasn't been explicitly configured.
 *
 * On hybrid laptops (iGPU + dGPU) the default is "Let Windows decide",
 * which often pins games to the integrated GPU until the user manually
 * adds a per-app exception in Settings → System → Display → Graphics.
 * Writing `DirectXUserGlobalSettings = "GpuPreference=2;"` flips the
 * global default to the discrete GPU. Per-app overrides still win.
 *
 * On desktops with a single GPU this is a harmless no-op.
 */
export const gpuPerfPreferenceHighTweak = registryToggle({
  id: 'gaming.gpu-perf-preference-high',
  category: 'gaming',
  name: 'GPU tercihi: yüksek performans',
  description:
    "DirectX kullanıcı GPU tercihi global olarak 'Yüksek Performans'a çekilir. Hybrid laptop'larda oyunlar varsayılan olarak dGPU üzerinde açılır.",
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  reference:
    'https://learn.microsoft.com/windows/win32/direct3ddxgi/dxgi-graphics-perf-preferences',
  applied: [
    {
      key: DXGI_PREFS,
      name: 'DirectXUserGlobalSettings',
      type: 'REG_SZ',
      data: 'GpuPreference=2;'
    }
  ],
  revert: [{ key: DXGI_PREFS, name: 'DirectXUserGlobalSettings', remove: true }]
});
