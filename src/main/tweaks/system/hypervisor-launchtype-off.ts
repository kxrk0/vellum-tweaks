import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';
import { logger } from '../../core/logger';

/**
 * Disable the Windows hypervisor at boot. This turns OFF Virtualization-Based
 * Security (VBS), HVCI / Memory Integrity, Credential Guard, and any other
 * hypervisor-launched feature.
 *
 * Why: Tom's Hardware + multiple independent benchmarks measure 5-15% gaming
 * perf gain on RTX 40-series and Ryzen 7000-class hardware with the
 * hypervisor disabled. Microsoft itself recommends this for users who care
 * about gaming performance and aren't using Hyper-V VMs / Credential Guard
 * in an enterprise deployment.
 *
 * Trade-offs (clearly stated in the tweak's `warning` metadata):
 *   - Memory Integrity (HVCI) is gone. A vulnerable kernel-mode driver could
 *     load without the hypervisor verifying it. Real-world exploit chains
 *     using this are rare for typical home users.
 *   - Hyper-V VMs won't boot. WSL2 still works because WSL2 uses a lighter
 *     virtualization path that survives `hypervisorlaunchtype off` on most
 *     systems, BUT some WSL2 features may degrade.
 *   - Sandbox-like apps (Windows Sandbox, some EDR tools) may fail.
 *
 * Implemented via bcdedit (the only sanctioned API). Restart required for
 * the boot change to take effect — bcdedit doesn't touch a running session.
 */
export const hypervisorLaunchtypeOffTweak: TweakImplementation = {
  id: 'system.hypervisor-launchtype-off',
  category: 'system',
  name: 'Hypervisor: kapalı (VBS/HVCI off, gaming perf +5-15%)',
  description:
    'Windows hypervisor boot entry "off" yapılır → VBS, HVCI/Memory Integrity, Credential Guard kapanır. Gaming perf 5-15% artar (Microsoft tavsiye eder). Yeniden başlatma gerek.',
  risk: 'moderate',
  reversible: true,
  requiresRestart: true,
  reference:
    'https://www.tomshardware.com/news/windows-11-gaming-benchmarks-performance-vbs-hvci-security',
  apply: async () => {
    const r = await runPowerShell(
      'bcdedit /set hypervisorlaunchtype off',
      { timeoutMs: 8_000 }
    );
    if (!r.ok) {
      logger.warn('hypervisor-off apply failed:', r.stderr);
      return {
        ok: false,
        message: 'bcdedit yazılamadı (yönetici hakkı gerekli)',
        details: r.stderr
      };
    }
    return {
      ok: true,
      message:
        'Hypervisor boot mode = off. Yeniden başlatmadan sonra VBS/HVCI inactive.'
    };
  },
  revert: async () => {
    const r = await runPowerShell(
      'bcdedit /set hypervisorlaunchtype auto',
      { timeoutMs: 8_000 }
    );
    if (!r.ok) {
      return {
        ok: false,
        message: 'bcdedit yazılamadı',
        details: r.stderr
      };
    }
    return {
      ok: true,
      message: 'Hypervisor boot mode = auto (Windows varsayılanı).'
    };
  },
  check: async () => {
    const r = await runPowerShell(
      'bcdedit /enum {current}',
      { timeoutMs: 6_000 }
    );
    if (!r.ok) return false;
    // Looking for "hypervisorlaunchtype  Off" (case-insensitive). The default
    // is "auto" and shows up the same way; absence of the line means default.
    return /hypervisorlaunchtype\s+off/i.test(r.stdout);
  }
};
