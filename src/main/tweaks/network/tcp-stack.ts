import { runPowerShell } from '../../core/powershell';
import { backupJson } from '../../core/backup';
import type { TweakImplementation, } from '../types';
import type { TweakResult } from '@shared/types';

interface TcpState {
  autoTuning: string;
  rss: string;
  chimney: string;
  heuristics: string;
  congestion: string;
}

async function readTcp(): Promise<TcpState | null> {
  const ps = `
    $g = netsh int tcp show global
    $h = (Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Internet Settings' -Name TcpAutotuning -ErrorAction SilentlyContinue).TcpAutotuning
    $g | Out-String
    $h
  `;
  const r = await runPowerShell(ps, { timeoutMs: 10_000 });
  if (!r.ok) return null;
  const out = r.stdout;
  const get = (label: RegExp): string => (out.match(label)?.[1] ?? '').trim();
  return {
    autoTuning: get(/Receive Window Auto-Tuning Level\s*:\s*(\S+)/i),
    rss: get(/Receive-Side Scaling State\s*:\s*(\S+)/i),
    chimney: get(/Chimney Offload State\s*:\s*(\S+)/i),
    heuristics: get(/Window Scaling heuristics\s*:\s*(\S+)/i),
    congestion: get(/(Default Template|Congestion Control Provider)\s*:\s*(\S+)/i) ?? 'cubic'
  };
}

async function applyTcp(): Promise<TweakResult> {
  const before = await readTcp();
  if (before) backupJson('network.tcp-stack', before);
  const ps = [
    'netsh int tcp set global autotuninglevel=normal',
    'netsh int tcp set global rss=enabled',
    'netsh int tcp set global chimney=disabled',
    'netsh int tcp set heuristics disabled',
    'netsh int tcp set supplemental Internet congestionprovider=ctcp'
  ].join('; ');
  const r = await runPowerShell(ps, { timeoutMs: 30_000 });
  return r.ok
    ? { ok: true, message: 'TCP yığını güncellendi', details: r.stdout }
    : { ok: false, message: 'netsh hata verdi', details: r.stderr || r.stdout };
}

async function revertTcp(): Promise<TweakResult> {
  const ps = [
    'netsh int tcp set global autotuninglevel=normal',
    'netsh int tcp set global rss=enabled',
    'netsh int tcp set global chimney=automatic',
    'netsh int tcp set heuristics enabled',
    'netsh int tcp set supplemental Internet congestionprovider=default'
  ].join('; ');
  const r = await runPowerShell(ps, { timeoutMs: 30_000 });
  return r.ok
    ? { ok: true, message: 'Varsayılana döndürüldü', details: r.stdout }
    : { ok: false, message: 'netsh hata verdi', details: r.stderr || r.stdout };
}

async function check(): Promise<boolean> {
  const s = await readTcp();
  if (!s) return false;
  return (
    s.autoTuning.toLowerCase() === 'normal' &&
    s.rss.toLowerCase() === 'enabled' &&
    s.chimney.toLowerCase() === 'disabled' &&
    s.heuristics.toLowerCase() === 'disabled'
  );
}

// Reference: https://learn.microsoft.com/windows-server/networking/technologies/network-subsystem/net-sub-performance-tuning-nics
export const tcpStackTweak: TweakImplementation = {
  id: 'network.tcp-stack',
  category: 'network',
  name: 'TCP yığını ayarları',
  description:
    'AutoTuning normal, RSS açık, Chimney kapalı, heuristics kapalı, congestion provider CTCP. Linkler genelinde daha tutarlı throughput.',
  risk: 'moderate',
  reversible: true,
  requiresRestart: false,
  reference: 'https://learn.microsoft.com/windows-server/networking/technologies/network-subsystem/net-sub-performance-tuning-nics',
  apply: applyTcp,
  revert: revertTcp,
  check
};
