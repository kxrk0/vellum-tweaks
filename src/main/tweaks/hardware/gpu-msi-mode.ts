import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';

/**
 * Force Message-Signaled Interrupts (MSI) mode for the discovered display
 * adapter. MSI delivers IRQs straight to a CPU instead of going through
 * the legacy IRQ line, which usually shaves 1-2ms of input lag and
 * reduces DPC latency on game-dominant workloads.
 *
 * This is genuinely advanced: a wrong PCI sub-device key under
 * `MessageSignaledInterruptProperties` can cause black screens on next
 * boot. We narrow the search to the active display adapter only.
 */
const PS_FIND_KEY = `
  $adapter = Get-PnpDevice -Class Display -Status OK | Select-Object -First 1
  if (-not $adapter) { return 'NO_ADAPTER' }
  $instanceId = $adapter.InstanceId
  # The MSI properties live one level under each device's enum path.
  $base = "HKLM:\\SYSTEM\\CurrentControlSet\\Enum\\$instanceId\\Device Parameters\\Interrupt Management\\MessageSignaledInterruptProperties"
  return $base
`;

const PS_APPLY = `
  ${PS_FIND_KEY}
`;

const PS_CHECK = `
  $adapter = Get-PnpDevice -Class Display -Status OK | Select-Object -First 1
  if (-not $adapter) { return 'NO' }
  $base = "HKLM:\\SYSTEM\\CurrentControlSet\\Enum\\$($adapter.InstanceId)\\Device Parameters\\Interrupt Management\\MessageSignaledInterruptProperties"
  if (-not (Test-Path $base)) { return 'NO' }
  $v = (Get-ItemProperty $base -Name MSISupported -ErrorAction SilentlyContinue).MSISupported
  if ($v -eq 1) { 'YES' } else { 'NO' }
`;

async function getKeyPath(): Promise<string | null> {
  const r = await runPowerShell(PS_FIND_KEY, { timeoutMs: 8_000 });
  if (!r.ok) return null;
  const line = r.stdout.trim().split(/\r?\n/).pop()?.trim();
  if (!line || line === 'NO_ADAPTER' || !line.includes('MessageSignaled')) return null;
  return line;
}

export const gpuMsiModeTweak: TweakImplementation = {
  id: 'hardware.gpu-msi-mode',
  category: 'hardware',
  name: 'GPU: MSI interrupt modu',
  description:
    "Görüntü adaptörünü Message-Signaled Interrupts moduna alır. DPC latency'yi düşürür, input gecikmesinden ~1-2ms keser.",
  risk: 'advanced',
  reversible: true,
  requiresRestart: true,
  reference:
    'https://learn.microsoft.com/windows-hardware/drivers/kernel/introduction-to-message-signaled-interrupts',
  apply: async () => {
    const key = await getKeyPath();
    if (!key) {
      return {
        ok: false,
        message: 'Aktif görüntü adaptörü bulunamadı.'
      };
    }
    const ps = `
      $key = '${key}'
      if (-not (Test-Path $key)) { New-Item -Path $key -Force | Out-Null }
      Set-ItemProperty -Path $key -Name 'MSISupported' -Type DWord -Value 1
      'OK'
    `;
    const r = await runPowerShell(ps, { timeoutMs: 8_000 });
    return r.ok
      ? {
          ok: true,
          message: 'MSI mode etkinleştirildi. Yeniden başlatma sonrası aktif olur.'
        }
      : { ok: false, message: 'Yazılamadı', details: r.stderr };
  },
  revert: async () => {
    const key = await getKeyPath();
    if (!key) return { ok: true, message: 'Adaptör bulunamadı, revert no-op.' };
    const ps = `
      $key = '${key}'
      if (Test-Path $key) {
        Remove-ItemProperty -Path $key -Name 'MSISupported' -ErrorAction SilentlyContinue
      }
      'OK'
    `;
    const r = await runPowerShell(ps, { timeoutMs: 8_000 });
    return r.ok
      ? { ok: true, message: 'MSI mode override kaldırıldı.' }
      : { ok: false, message: 'Geri alınamadı', details: r.stderr };
  },
  check: async () => {
    const r = await runPowerShell(PS_CHECK, { timeoutMs: 6_000 });
    return r.ok && /YES/.test(r.stdout);
  },
  isAvailable: async () => {
    const ps = `
      $a = Get-PnpDevice -Class Display -Status OK -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($a) { 'YES' } else { 'NO' }
    `;
    const r = await runPowerShell(ps, { timeoutMs: 5_000 });
    return r.ok && /YES/.test(r.stdout)
      ? { available: true }
      : {
          available: false,
          reason: 'Sistemde aktif bir görüntü adaptörü algılanamadı.'
        };
  }
};
void PS_APPLY;
