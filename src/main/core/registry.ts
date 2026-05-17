import { runReg } from './powershell';

export type RegValueType =
  | 'REG_SZ'
  | 'REG_EXPAND_SZ'
  | 'REG_DWORD'
  | 'REG_QWORD'
  | 'REG_MULTI_SZ'
  | 'REG_BINARY';

export interface RegValueSpec {
  key: string;
  name: string;
  type: RegValueType;
  data: string | number;
}

function dataToString(v: RegValueSpec): string {
  if (v.type === 'REG_DWORD' || v.type === 'REG_QWORD') {
    if (typeof v.data === 'number') return `0x${v.data.toString(16)}`;
    return v.data;
  }
  return String(v.data);
}

export async function setValue(spec: RegValueSpec): Promise<boolean> {
  const args = [
    'ADD',
    spec.key,
    '/v',
    spec.name,
    '/t',
    spec.type,
    '/d',
    dataToString(spec),
    '/f'
  ];
  const r = await runReg(args);
  return r.ok;
}

export async function deleteValue(key: string, name: string): Promise<boolean> {
  const r = await runReg(['DELETE', key, '/v', name, '/f']);
  // exit 1 just means value didn't exist — treat as ok.
  return r.ok || r.exitCode === 1;
}

export async function deleteKey(key: string): Promise<boolean> {
  const r = await runReg(['DELETE', key, '/f']);
  return r.ok || r.exitCode === 1;
}

export async function readValueRaw(key: string, name: string): Promise<string | null> {
  const r = await runReg(['QUERY', key, '/v', name]);
  if (!r.ok) return null;
  // reg query output: indented lines with "Name  TYPE  Data"
  const re = new RegExp(`\\s*${name.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}\\s+REG_[A-Z_]+\\s+(.*)`, 'i');
  const m = r.stdout.match(re);
  return m ? (m[1] ?? '').trim() : null;
}

export async function readDword(key: string, name: string): Promise<number | null> {
  const raw = await readValueRaw(key, name);
  if (raw === null) return null;
  if (raw.startsWith('0x')) return Number.parseInt(raw, 16);
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : null;
}

export async function valueEquals(spec: RegValueSpec): Promise<boolean> {
  if (spec.type === 'REG_DWORD' || spec.type === 'REG_QWORD') {
    const cur = await readDword(spec.key, spec.name);
    return cur === Number(spec.data);
  }
  const raw = await readValueRaw(spec.key, spec.name);
  if (raw === null) return false;
  return raw === String(spec.data);
}

export async function applyValues(specs: RegValueSpec[]): Promise<{ ok: boolean; details: string[] }> {
  const details: string[] = [];
  let allOk = true;
  for (const s of specs) {
    const ok = await setValue(s);
    details.push(`${ok ? '✓' : '✗'} ${s.key}\\${s.name} = ${s.data}`);
    if (!ok) allOk = false;
  }
  return { ok: allOk, details };
}
