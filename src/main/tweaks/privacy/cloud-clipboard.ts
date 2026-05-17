import { registryToggle } from '../helpers';

const SYSTEM = 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\System';

// Reference: https://learn.microsoft.com/windows/client-management/mdm/policy-csp-system
export const cloudClipboardTweak = registryToggle({
  id: 'privacy.disable-cloud-clipboard',
  category: 'privacy',
  name: 'Bulut panoyu kapat',
  description:
    'Pano içeriğinin Microsoft hesabınız üzerinden cihazlar arasında senkronize edilmesini engeller.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [
    { key: SYSTEM, name: 'AllowClipboardHistory', type: 'REG_DWORD', data: 0 },
    { key: SYSTEM, name: 'AllowCrossDeviceClipboard', type: 'REG_DWORD', data: 0 }
  ],
  revert: [
    { key: SYSTEM, name: 'AllowClipboardHistory', defaultData: 1 },
    { key: SYSTEM, name: 'AllowCrossDeviceClipboard', defaultData: 1 }
  ]
});
