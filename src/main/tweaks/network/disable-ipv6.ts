import { registryToggle } from '../helpers';

const TCPIP6_PARAMS = 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\Tcpip6\\Parameters';

// Reference: https://learn.microsoft.com/troubleshoot/windows-server/networking/configure-ipv6-in-windows
//
// 0xff = disable all IPv6 components (most aggressive)
// 0x20 = prefer IPv4 over IPv6 (less invasive, often enough for gaming)
//
// We use 0xff with a clear "moderate" risk so a user that runs IPv6-dependent
// services (some VPNs, Hyper-V networking) can avoid the tweak.
export const disableIPv6Tweak = registryToggle({
  id: 'network.disable-ipv6',
  category: 'network',
  name: 'IPv6\'yı kapat',
  description:
    'Sadece IPv4 kullanan oyunlarda DNS gecikmesini ve çift-stack route seçim sürelerini ortadan kaldırır. IPv6\'ya bağımlı VPN veya Hyper-V kullanıyorsanız açmayın.',
  risk: 'moderate',
  reversible: true,
  requiresRestart: true,
  reference:
    'https://learn.microsoft.com/troubleshoot/windows-server/networking/configure-ipv6-in-windows',
  applied: [
    { key: TCPIP6_PARAMS, name: 'DisabledComponents', type: 'REG_DWORD', data: 0xff }
  ],
  revert: [{ key: TCPIP6_PARAMS, name: 'DisabledComponents', remove: true }]
});
