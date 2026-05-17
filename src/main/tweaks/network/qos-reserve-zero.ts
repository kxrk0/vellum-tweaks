import { registryToggle } from '../helpers';

const PSCHED = 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\Psched';

/**
 * Set the QoS Packet Scheduler "reservable bandwidth" to 0.
 *
 * On every Windows install, the QoS Packet Scheduler reserves 20% of the
 * link's bandwidth for QoS-flagged traffic by default. In practice almost
 * nothing on a consumer machine actually uses that reservation, so the
 * 20% just sits idle — game packets contend for the remaining 80%.
 *
 * Writing NonBestEffortLimit = 0 frees that reserved slice. You don't
 * gain anything if no traffic was using it before, but it removes the
 * reservation in case some background driver was holding it.
 */
export const qosReserveZeroTweak = registryToggle({
  id: 'network.qos-reserve-zero',
  category: 'network',
  name: 'QoS rezerve %0',
  description:
    'NonBestEffortLimit = 0 — QoS Packet Scheduler için varsayılan %20 rezervasyon kalkar. Tüm bant genişliği best-effort\'a açılır.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  reference:
    'https://learn.microsoft.com/troubleshoot/windows-server/networking/qos-packet-scheduler-bandwidth-reservation',
  applied: [{ key: PSCHED, name: 'NonBestEffortLimit', type: 'REG_DWORD', data: 0 }],
  revert: [{ key: PSCHED, name: 'NonBestEffortLimit', remove: true }]
});
