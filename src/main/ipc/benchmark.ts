import { ipcMain } from 'electron';
import os from 'node:os';
import { IPC } from '@shared/ipc-channels';
import type { BenchmarkResult } from '@shared/types';
import { runPowerShell } from '../core/powershell';

async function pingMs(): Promise<number | null> {
  const ps = `
    try {
      $r = Test-Connection -ComputerName 8.8.8.8 -Count 4 -ErrorAction Stop
      [int](($r | Measure-Object -Property ResponseTime -Average).Average)
    } catch { 'NA' }
  `;
  const r = await runPowerShell(ps, { timeoutMs: 8_000 });
  if (!r.ok) return null;
  const out = r.stdout.trim();
  if (out === 'NA' || !out) return null;
  const n = Number.parseInt(out, 10);
  return Number.isFinite(n) ? n : null;
}

async function processCount(): Promise<number> {
  const r = await runPowerShell('(Get-Process).Count', { timeoutMs: 8_000 });
  if (!r.ok) return 0;
  return Number.parseInt(r.stdout.trim(), 10) || 0;
}

async function runningServiceCount(): Promise<number> {
  const r = await runPowerShell(
    "(Get-Service | Where-Object Status -eq 'Running').Count",
    { timeoutMs: 10_000 }
  );
  if (!r.ok) return 0;
  return Number.parseInt(r.stdout.trim(), 10) || 0;
}

async function runBenchmark(): Promise<BenchmarkResult> {
  const totalMb = Math.round(os.totalmem() / (1024 * 1024));
  const freeMb = Math.round(os.freemem() / (1024 * 1024));

  // Run PowerShell-backed metrics in parallel — they're independent and the
  // ping is the slowest (~2s).
  const [ping, procs, services] = await Promise.all([
    pingMs(),
    processCount(),
    runningServiceCount()
  ]);

  return {
    ts: Date.now(),
    pingMs: ping,
    processCount: procs,
    freeMemoryMb: freeMb,
    totalMemoryMb: totalMb,
    uptimeSeconds: Math.round(os.uptime()),
    runningServiceCount: services
  };
}

export function registerBenchmarkHandlers(): void {
  ipcMain.handle(IPC.Benchmark.Run, () => runBenchmark());
}
