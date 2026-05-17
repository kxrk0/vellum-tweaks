import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';
import { anyAdapterSupportsRsc } from './nic-probe';

/**
 * Disable Receive Segment Coalescing on every active adapter. RSC is the
 * receive-side counterpart to LSO: the NIC merges multiple adjacent
 * segments into a single large packet before raising the receive
 * interrupt, trading latency for CPU efficiency.
 *
 * For game traffic the trade is firmly bad — game servers send small,
 * timing-critical packets and we want each one delivered immediately.
 * Disable both v4 and v6 globally. Wi-Fi adapters typically don't expose
 * RSC (so the cmdlet quietly skips them).
 */
export const disableRscTweak: TweakImplementation = {
  id: 'network.disable-rsc',
  category: 'network',
  name: 'RSC (Receive Coalescing) kapat',
  description:
    'Tüm aktif adaptörlerde IPv4 + IPv6 Receive Segment Coalescing kapatılır. Gelen oyun paketleri batch yerine teker teker işlenir.',
  risk: 'moderate',
  reversible: true,
  requiresRestart: false,
  reference:
    'https://learn.microsoft.com/powershell/module/netadapter/set-netadapterrsc',
  apply: async () => {
    const r = await runPowerShell(
      `Get-NetAdapterRsc -ErrorAction SilentlyContinue | ForEach-Object {
         try { Set-NetAdapterRsc -Name $_.Name -IPv4Enabled $false -IPv6Enabled $false -ErrorAction Stop } catch {}
       }
       'OK'`,
      { timeoutMs: 15_000 }
    );
    return r.ok
      ? { ok: true, message: 'RSC IPv4+IPv6 kapatıldı' }
      : { ok: false, message: 'Set-NetAdapterRsc fail', details: r.stderr };
  },
  revert: async () => {
    const r = await runPowerShell(
      `Get-NetAdapterRsc -ErrorAction SilentlyContinue | ForEach-Object {
         try { Set-NetAdapterRsc -Name $_.Name -IPv4Enabled $true -IPv6Enabled $true -ErrorAction Stop } catch {}
       }
       'OK'`,
      { timeoutMs: 15_000 }
    );
    return r.ok
      ? { ok: true, message: 'RSC yeniden açıldı' }
      : { ok: false, message: 'Geri alınamadı', details: r.stderr };
  },
  check: async () => {
    const r = await runPowerShell(
      `$rsc = Get-NetAdapterRsc -ErrorAction SilentlyContinue
       if (-not $rsc) { 'NO' }
       elseif (($rsc | Where-Object { $_.IPv4Enabled -eq $false -or $_.IPv6Enabled -eq $false }).Count -gt 0) { 'YES' }
       else { 'NO' }`,
      { timeoutMs: 8_000 }
    );
    return r.ok && /YES/.test(r.stdout);
  },
  isAvailable: async () => {
    const has = await anyAdapterSupportsRsc();
    return has
      ? { available: true }
      : { available: false, reason: 'Aktif NIC sürücüleri RSC OID\'ini uygulamıyor.' };
  }
};
