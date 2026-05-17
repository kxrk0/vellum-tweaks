import { registryToggle } from '../helpers';

const DWM = 'HKLM\\SOFTWARE\\Microsoft\\Windows\\Dwm';

/**
 * Disable Multi-Plane Overlay (MPO) hardware composition.
 *
 * MPO lets the GPU composite multiple swap chains (game + cursor +
 * notification overlay) directly in display hardware instead of going
 * through DWM. On paper a clear win; in practice it's the single most
 * cited cause of game flickering, frame drops, and hard crashes on Win11
 * — Microsoft has shipped multiple driver hotfixes for it. AMD published
 * an entire FAQ recommending disabling it for affected users.
 *
 * `OverlayTestMode = 5` is the documented "MPO disabled" override. When
 * it's set, DWM falls back to traditional GPU composition. Slight CPU/GPU
 * cost increase; in exchange you stop hitting MPO bugs.
 */
export const mpoDisableTweak = registryToggle({
  id: 'gaming.mpo-disable',
  category: 'gaming',
  name: 'MPO (Multi-Plane Overlay) kapat',
  description:
    "OverlayTestMode = 5 — MPO devre dışı kalır, DWM klasik kompozisyona düşer. Oyun titreşim ve flicker bug'larını engeller.",
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  reference:
    'https://www.amd.com/en/support/kb/release-notes/rn-rad-win-multi-plane-overlay',
  applied: [
    {
      key: DWM,
      name: 'OverlayTestMode',
      type: 'REG_DWORD',
      data: 5
    }
  ],
  revert: [{ key: DWM, name: 'OverlayTestMode', remove: true }]
});
