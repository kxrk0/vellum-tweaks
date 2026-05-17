import { registryToggle } from '../helpers';

const KEY = 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows NT\\DNSClient';

/**
 * Disable Smart Multi-Homed Name Resolution (SMHNR).
 *
 * SMHNR was Microsoft's "helpful" attempt to parallel-query DNS servers
 * across multiple network interfaces simultaneously. On a typical home
 * setup with just one active NIC it does nothing; on systems with WiFi +
 * Ethernet, VPN tunnels, or virtual adapters, it broadcasts the query to
 * EVERY adapter and uses whichever response comes back first.
 *
 * The downside: leaks DNS queries across adapter contexts (privacy issue
 * with VPNs that promise DNS isolation), and on contended networks the
 * response from a slow adapter can race the fast one and create jitter
 * in DNS resolution times. Game launchers (Riot, Steam, Battle.net) hit
 * many DNS-resolved hostnames during connection setup, so a slow adapter
 * dragging resolution adds 50-200ms of perceived launch lag.
 *
 * Setting `DisableSmartNameResolution = 1` forces DNS through the
 * primary adapter only (Windows' interface-priority order).
 */
export const dnsSmhnrOffTweak = registryToggle({
  id: 'network.dns-smhnr-off',
  category: 'network',
  name: 'DNS: Smart Multi-Homed Name Resolution kapalı',
  description:
    'DNS sorguları sadece primary adapter üzerinden gider. Multi-NIC sistemlerde (VPN/WiFi+Ethernet) DNS yanıtı belirgin hızlanır, oyun launcher start-up cycle\'ı kısalır.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [
    { key: KEY, name: 'DisableSmartNameResolution', type: 'REG_DWORD', data: 1 }
  ],
  revert: [
    { key: KEY, name: 'DisableSmartNameResolution', remove: true }
  ]
});
