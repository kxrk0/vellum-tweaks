import { app } from 'electron';
import path from 'node:path';
import fs from 'node:fs';

interface AppliedState {
  appliedIds: string[];
}

const FILE = () => path.join(app.getPath('userData'), 'applied-tweaks.json');

function read(): AppliedState {
  try {
    const raw = fs.readFileSync(FILE(), 'utf-8');
    const parsed = JSON.parse(raw) as AppliedState;
    return { appliedIds: Array.isArray(parsed.appliedIds) ? parsed.appliedIds : [] };
  } catch {
    return { appliedIds: [] };
  }
}

function write(state: AppliedState): void {
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  fs.writeFileSync(FILE(), JSON.stringify(state, null, 2), 'utf-8');
}

export function markApplied(id: string): void {
  const s = read();
  if (!s.appliedIds.includes(id)) {
    s.appliedIds.push(id);
    write(s);
  }
}

export function markReverted(id: string): void {
  const s = read();
  s.appliedIds = s.appliedIds.filter((x) => x !== id);
  write(s);
}

export function isMarkedApplied(id: string): boolean {
  return read().appliedIds.includes(id);
}

export function listApplied(): string[] {
  return read().appliedIds.slice();
}
