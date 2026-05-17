import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';
import { logger } from '../../core/logger';

/**
 * Switch the Internet TCP template's congestion provider from CUBIC (the
 * Win10+ default) to CTCP (Compound TCP).
 *
 * CUBIC is optimised for high-bandwidth, high-RTT bulk transfers — it
 * grows the congestion window aggressively and tolerates moderate loss as
 * a feature. For interactive game traffic with small packets and tight
 * RTT, that aggression manifests as bursty send patterns and microbursts
 * that translate into perceived jitter.
 *
 * CTCP combines a delay component with the loss-based component, which
 * means it backs off earlier on the slightest RTT inflation. For real-time
 * interactive workloads on consumer last-mile links (cable/fibre with
 * occasional contention) it produces noticeably steadier RTTs.
 *
 * `netsh int tcp set supplemental` writes a per-template setting; we
 * touch only the `Internet` template (used for routable destinations,
 * which is what game servers always are). LAN traffic stays on the
 * `Datacenter` / `Compat` templates and is unaffected.
 */
export const tcpCongestionCtcpTweak: TweakImplementation = {
  id: 'network.tcp-congestion-ctcp',
  category: 'network',
  name: 'TCP: CTCP congestion (jitter ↓ on internet RTT)',
  description:
    'Internet template congestion provider CUBIC → CTCP. Compound TCP gecikmeye dayalı erken yedekleme yapar; oyun paketleri için RTT daha düz olur.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  apply: async () => {
    const r = await runPowerShell(
      'netsh int tcp set supplemental Internet congestionprovider=ctcp',
      { timeoutMs: 8_000 }
    );
    if (!r.ok) {
      logger.warn('tcp-congestion-ctcp apply failed:', r.stderr);
      return { ok: false, message: 'netsh çağrısı başarısız', details: r.stderr };
    }
    return { ok: true, message: 'Internet template → CTCP congestion provider' };
  },
  revert: async () => {
    const r = await runPowerShell(
      'netsh int tcp set supplemental Internet congestionprovider=cubic',
      { timeoutMs: 8_000 }
    );
    if (!r.ok) {
      return { ok: false, message: 'netsh çağrısı başarısız', details: r.stderr };
    }
    return { ok: true, message: 'Internet template → CUBIC (Windows varsayılanı)' };
  },
  check: async () => {
    const r = await runPowerShell(
      'netsh int tcp show supplemental Internet',
      { timeoutMs: 6_000 }
    );
    if (!r.ok) return false;
    return /Congestion\s+Control\s+Provider\s*:\s*CTCP/i.test(r.stdout);
  }
};
