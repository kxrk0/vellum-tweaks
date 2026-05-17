import { backupMultipleKeys } from '../core/backup';
import {
  applyValues,
  deleteValue,
  setValue,
  valueEquals,
  type RegValueSpec
} from '../core/registry';
import type { TweakDescriptor, TweakResult } from '@shared/types';
import type { TweakImplementation } from './types';

interface RegistryToggleConfig extends TweakDescriptor {
  applied: RegValueSpec[];
  /**
   * What to do on revert per value: either restore the prior value (provide
   * `defaultData`) or delete the entry. If both are missing, the value is left
   * untouched, which is rarely what you want.
   */
  revert: { key: string; name: string; type?: RegValueSpec['type']; defaultData?: string | number; remove?: boolean }[];
}

/**
 * Build a TweakImplementation for the common case: one or more registry values
 * are set on apply, and either restored to a default or removed on revert.
 */
export function registryToggle(cfg: RegistryToggleConfig): TweakImplementation {
  const keys = Array.from(new Set(cfg.applied.map((s) => s.key)));

  const apply = async (): Promise<TweakResult> => {
    await backupMultipleKeys(keys, cfg.id);
    const r = await applyValues(cfg.applied);
    return r.ok
      ? { ok: true, message: `${cfg.applied.length} kayıt değeri güncellendi`, details: r.details.join('\n') }
      : { ok: false, message: 'Bazı değerler yazılamadı', details: r.details.join('\n') };
  };

  const revert = async (): Promise<TweakResult> => {
    const lines: string[] = [];
    let allOk = true;
    for (const r of cfg.revert) {
      let ok = false;
      if (r.remove) {
        ok = await deleteValue(r.key, r.name);
        lines.push(`${ok ? '✓' : '✗'} delete ${r.key}\\${r.name}`);
      } else if (r.defaultData !== undefined) {
        ok = await setValue({
          key: r.key,
          name: r.name,
          type: r.type ?? 'REG_DWORD',
          data: r.defaultData
        });
        lines.push(`${ok ? '✓' : '✗'} restore ${r.key}\\${r.name} = ${r.defaultData}`);
      }
      if (!ok) allOk = false;
    }
    return { ok: allOk, message: allOk ? 'Geri alındı' : 'Bazı değerler geri alınamadı', details: lines.join('\n') };
  };

  const check = async (): Promise<boolean> => {
    for (const v of cfg.applied) {
      if (!(await valueEquals(v))) return false;
    }
    return true;
  };

  const {
    id,
    category,
    name,
    description,
    risk,
    reversible,
    requiresRestart,
    reference,
    tier,
    subcategory,
    warning,
    recommended
  } = cfg;
  return {
    id,
    category,
    name,
    description,
    risk,
    reversible,
    requiresRestart,
    reference,
    tier,
    subcategory,
    warning,
    recommended,
    apply,
    revert,
    check
  };
}
