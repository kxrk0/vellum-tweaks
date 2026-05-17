import { registryToggle } from '../helpers';

const COMM = 'HKCU\\Software\\Microsoft\\Multimedia\\Audio';

/**
 * Stops Windows from auto-attenuating ("ducking") game audio when the system
 * detects communication activity (Discord/Teams/incoming Skype, etc.). Default
 * behavior is to drop other sounds by 80% for the duration of the call —
 * which is exactly the moment a competitive player needs full positional
 * audio. UserDuckingPreference = 3 means "Do nothing" — leave game audio
 * alone, the comm app handles its own mixing.
 */
export const audioCommNoDuckTweak = registryToggle({
  id: 'hardware.audio-comm-no-duck',
  category: 'hardware',
  name: 'Ses: çağrı sırasında oyun sesi kısma',
  description:
    'Discord/Skype/Teams aktifken Windows oyun sesini %80 düşürür. Bu ducking davranışını tamamen kapatır — pozisyonel ses bütünlüğü korunur.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [
    { key: COMM, name: 'UserDuckingPreference', type: 'REG_DWORD', data: 3 }
  ],
  revert: [
    { key: COMM, name: 'UserDuckingPreference', remove: true }
  ]
});
