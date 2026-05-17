import { registryToggle } from '../helpers';

const DWM_TASK =
  'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile\\Tasks\\DWM';

/**
 * DWM is the compositor that hands every frame to the display. Its thread
 * priority + I/O class come from the MMCSS "DWM" task profile. The Windows
 * default leans conservative ("Medium" scheduling, Priority 2-5). Bumping
 * the task to Priority 6 + High scheduling category + High SFIO is the
 * canonical "smoother window pacing" change recommended in MS Learn for
 * latency-sensitive desktop work.
 *
 * Net effect: DWM no longer has to compete for scheduling slots with
 * background driver threads — measurable as a small but consistent
 * reduction in mouse-to-photon latency on borderless / windowed games.
 */
export const dwmMmcssPriorityTweak = registryToggle({
  id: 'gaming.dwm-mmcss-priority',
  category: 'gaming',
  name: 'DWM kompozitör önceliği',
  description:
    'DWM MMCSS profili Priority 6 + High scheduling + High SFIO yapılır. Borderless/windowed oyunlarda mouse-to-photon gecikmesi düşer.',
  risk: 'moderate',
  reversible: true,
  requiresRestart: true,
  reference:
    'https://learn.microsoft.com/windows/win32/procthread/multimedia-class-scheduler-service',
  applied: [
    { key: DWM_TASK, name: 'Priority', type: 'REG_DWORD', data: 6 },
    { key: DWM_TASK, name: 'Scheduling Category', type: 'REG_SZ', data: 'High' },
    { key: DWM_TASK, name: 'SFIO Priority', type: 'REG_SZ', data: 'High' },
    { key: DWM_TASK, name: 'GPU Priority', type: 'REG_DWORD', data: 8 }
  ],
  revert: [
    { key: DWM_TASK, name: 'Priority', type: 'REG_DWORD', defaultData: 2 },
    {
      key: DWM_TASK,
      name: 'Scheduling Category',
      type: 'REG_SZ',
      defaultData: 'Medium'
    },
    {
      key: DWM_TASK,
      name: 'SFIO Priority',
      type: 'REG_SZ',
      defaultData: 'Normal'
    },
    { key: DWM_TASK, name: 'GPU Priority', type: 'REG_DWORD', defaultData: 8 }
  ]
});
