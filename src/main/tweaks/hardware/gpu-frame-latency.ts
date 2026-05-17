import { registryToggle } from '../helpers';

const GFX = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers';

/**
 * TdrDelay = 10s (default 2). Game engines under heavy load occasionally
 * stall the GPU long enough for Windows' Timeout Detection & Recovery
 * (TDR) to crash the driver mid-game. Bumping the timeout lets demanding
 * scenes finish without a driver reset.
 *
 * Net effect on end-user FPS: small but measurable in shader-compile
 * stutter scenarios.
 */
export const gpuFrameLatencyTweak = registryToggle({
  id: 'hardware.gpu-frame-latency',
  category: 'hardware',
  name: 'GPU: TDR timeout uzat',
  description:
    'TdrDelay = 10s. Yoğun shader compile veya 8K asset yüklemede sürücü timeout reset\'ini engeller; mikro-stutter düşer.',
  risk: 'safe',
  reversible: true,
  requiresRestart: true,
  reference:
    'https://learn.microsoft.com/windows-hardware/drivers/display/timeout-detection-and-recovery',
  applied: [{ key: GFX, name: 'TdrDelay', type: 'REG_DWORD', data: 10 }],
  revert: [{ key: GFX, name: 'TdrDelay', remove: true }]
});
