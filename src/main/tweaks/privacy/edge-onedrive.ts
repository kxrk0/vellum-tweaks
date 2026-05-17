import { registryToggle } from '../helpers';
import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';

const EDGE_POLICY = 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge';
const ONEDRIVE_RUN = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';

export const edgeBackgroundTweak = registryToggle({
  id: 'privacy.edge-background',
  category: 'privacy',
  name: "Edge'in arka plan çalışmasını kapat",
  description:
    "BackgroundModeEnabled=0 ve StartupBoostEnabled=0 — Edge sadece açıkken kaynak kullanır.",
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [
    { key: EDGE_POLICY, name: 'BackgroundModeEnabled', type: 'REG_DWORD', data: 0 },
    { key: EDGE_POLICY, name: 'StartupBoostEnabled', type: 'REG_DWORD', data: 0 }
  ],
  revert: [
    { key: EDGE_POLICY, name: 'BackgroundModeEnabled', defaultData: 1 },
    { key: EDGE_POLICY, name: 'StartupBoostEnabled', defaultData: 1 }
  ]
});

export const oneDriveAutostartTweak: TweakImplementation = {
  id: 'privacy.disable-onedrive-autostart',
  category: 'privacy',
  name: "OneDrive otomatik başlatmasını kapat",
  description:
    'OneDrive Run girdisi kaldırılır; uygulamayı silmez, açılışta otomatik çalışmasını engeller.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  apply: async () => {
    // Save current value first via reg query for revert reference.
    const r = await runPowerShell(
      `try { (Get-ItemProperty '${ONEDRIVE_RUN.replace(/\\/g, '\\\\')}' -Name 'OneDrive' -ErrorAction Stop).OneDrive } catch { '' }`,
      { timeoutMs: 10_000 }
    );
    const previous = r.stdout.trim();
    const remove = await runPowerShell(
      `Remove-ItemProperty -Path '${ONEDRIVE_RUN.replace(/\\/g, '\\\\')}' -Name 'OneDrive' -ErrorAction SilentlyContinue; 'OK'`,
      { timeoutMs: 10_000 }
    );
    return remove.ok
      ? { ok: true, message: previous ? `Kaldırıldı (önceki: ${previous})` : 'Zaten yoktu' }
      : { ok: false, message: remove.stderr };
  },
  revert: async () => {
    const ps = `
      $oneDriveExe = "$env:LOCALAPPDATA\\Microsoft\\OneDrive\\OneDrive.exe"
      if (Test-Path $oneDriveExe) {
        Set-ItemProperty -Path '${ONEDRIVE_RUN.replace(/\\/g, '\\\\')}' -Name 'OneDrive' -Value "$oneDriveExe /background"
        'OK'
      } else { 'NOT_FOUND' }
    `;
    const r = await runPowerShell(ps, { timeoutMs: 10_000 });
    if (r.stdout.includes('NOT_FOUND')) return { ok: false, message: 'OneDrive bulunamadı' };
    return r.ok ? { ok: true, message: 'Otomatik başlatma yeniden eklendi' } : { ok: false, message: r.stderr };
  },
  check: async () => {
    const r = await runPowerShell(
      `try { (Get-ItemProperty '${ONEDRIVE_RUN.replace(/\\/g, '\\\\')}' -Name 'OneDrive' -ErrorAction Stop) | Out-Null; 'PRESENT' } catch { 'ABSENT' }`,
      { timeoutMs: 10_000 }
    );
    return r.stdout.includes('ABSENT');
  }
};

