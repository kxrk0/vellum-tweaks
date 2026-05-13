import { useEffect, useState, useCallback } from 'react';
import { Plus, Pencil, Trash2, X, Check, AlertCircle } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { ArchRule, ArchRuleKind, ArchitectureConfig } from '@shared/types';

/* ── Helpers ────────────────────────────────────────────────────────── */

const KIND_OPTIONS: { value: ArchRuleKind; label: string }[] = [
  { value: 'layer',             label: 'Layer'            },
  { value: 'naming',            label: 'Naming'           },
  { value: 'forbidden-import',  label: 'Forbidden Import' },
  { value: 'required-import',   label: 'Required Import'  },
  { value: 'custom',            label: 'Custom'           },
];

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `rule-${Date.now()}`;
}

function emptyRule(): Omit<ArchRule, 'id'> {
  return {
    kind: 'layer',
    description: '',
    severity: 'error',
  };
}

/* ── Edit modal ─────────────────────────────────────────────────────── */

interface EditModalProps {
  rule: Partial<ArchRule> & { id?: string };
  onSave: (rule: ArchRule) => void;
  onCancel: () => void;
}

function EditModal({ rule, onSave, onCancel }: EditModalProps) {
  const isNew = !rule.id;
  const [id, setId] = useState(rule.id ?? '');
  const [kind, setKind] = useState<ArchRuleKind>(rule.kind ?? 'layer');
  const [description, setDescription] = useState(rule.description ?? '');
  const [severity, setSeverity] = useState<ArchRule['severity']>(rule.severity ?? 'error');
  // YAML-ish textarea for the complex sub-fields
  const [detailYaml, setDetailYaml] = useState(() => {
    const r = rule as ArchRule;
    if (r.layers)         return JSON.stringify(r.layers, null, 2);
    if (r.naming)         return JSON.stringify(r.naming, null, 2);
    if (r.forbiddenImport) return JSON.stringify(r.forbiddenImport, null, 2);
    if (r.requiredImport)  return JSON.stringify(r.requiredImport, null, 2);
    if (r.custom)         return r.custom;
    return '';
  });
  const [jsonError, setJsonError] = useState('');

  const handleSave = useCallback(() => {
    const finalId = id.trim() || slugify(description || kind);
    let extra: Partial<ArchRule> = {};
    if (detailYaml.trim()) {
      try {
        const parsed: unknown = JSON.parse(detailYaml.trim());
        setJsonError('');
        switch (kind) {
          case 'layer':            extra = { layers: parsed as ArchRule['layers'] }; break;
          case 'naming':           extra = { naming: parsed as ArchRule['naming'] }; break;
          case 'forbidden-import': extra = { forbiddenImport: parsed as ArchRule['forbiddenImport'] }; break;
          case 'required-import':  extra = { requiredImport: parsed as ArchRule['requiredImport'] }; break;
          case 'custom':           break;
        }
      } catch (e) {
        setJsonError(e instanceof Error ? e.message : 'Invalid JSON');
        return;
      }
    }
    if (kind === 'custom' && detailYaml.trim()) {
      extra = { custom: detailYaml.trim() };
    }
    onSave({ id: finalId, kind, description, severity, ...extra });
  }, [id, kind, description, severity, detailYaml, onSave]);

  const detailPlaceholder: Record<ArchRuleKind, string> = {
    layer:             '[\n  { "name": "ui", "paths": ["src/renderer/**"], "canCall": ["shared"] },\n  { "name": "shared", "paths": ["src/shared/**"] }\n]',
    naming:            '{\n  "pattern": "PascalCase",\n  "appliesTo": "src/renderer/**/*.tsx",\n  "target": "filename"\n}',
    'forbidden-import': '{\n  "source": "src/renderer/**",\n  "forbidden": "node:*"\n}',
    'required-import':  '{\n  "source": "src/main/ipc/**",\n  "mustImport": "electron"\n}',
    custom:             'Describe the rule in plain language for model evaluation…',
  };

  return (
    <div
      className="absolute inset-0 z-50 flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,0.72)' }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}
    >
      <div
        className="vlm-surface-card relative flex flex-col gap-4 p-5"
        style={{ width: 540, maxHeight: '88vh', overflowY: 'auto' }}
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display text-[13.5px] font-semibold tracking-[-0.01em] text-text-primary">
            {isNew ? 'New rule' : 'Edit rule'}
          </h2>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close dialog"
            className="grid h-6 w-6 place-items-center rounded text-text-tertiary hover:bg-bg-elevated hover:text-text-primary"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex flex-col gap-3">
          <ModalField label="ID">
            <input
              type="text"
              value={id}
              onChange={(e) => setId(e.target.value)}
              placeholder={`auto-generated from description`}
              className="vlm-settings-input"
            />
          </ModalField>

          <div className="flex gap-3">
            <ModalField label="Kind" className="flex-1">
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as ArchRuleKind)}
                className="vlm-settings-input"
              >
                {KIND_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </ModalField>

            <ModalField label="Severity" className="flex-1">
              <select
                value={severity}
                onChange={(e) => setSeverity(e.target.value as ArchRule['severity'])}
                className="vlm-settings-input"
              >
                <option value="error">error</option>
                <option value="warning">warning</option>
                <option value="info">info</option>
              </select>
            </ModalField>
          </div>

          <ModalField label="Description">
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Human-readable description"
              className="vlm-settings-input"
            />
          </ModalField>

          <ModalField label={kind === 'custom' ? 'Rule text' : 'Config (JSON)'}>
            <textarea
              value={detailYaml}
              onChange={(e) => { setDetailYaml(e.target.value); setJsonError(''); }}
              placeholder={detailPlaceholder[kind]}
              className="vlm-settings-input font-mono text-[11.5px]"
              style={{ minHeight: 120, resize: 'vertical' }}
            />
            {jsonError && (
              <p className="mt-1 flex items-center gap-1 text-[11px] text-[var(--danger)]">
                <AlertCircle size={11} /> {jsonError}
              </p>
            )}
          </ModalField>
        </div>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="h-7 rounded px-3 text-[12px] font-medium border border-[var(--border-faint)] text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="vlm-cta"
          >
            <Check size={11} />
            Save rule
          </button>
        </div>
      </div>
    </div>
  );
}

function ModalField({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label className="text-[11px] font-medium uppercase tracking-[0.08em] text-text-muted">
        {label}
      </label>
      {children}
    </div>
  );
}

/* ── ArchitectureTab ────────────────────────────────────────────────── */

const SEVERITY_COLORS: Record<ArchRule['severity'], string> = {
  error:   'text-[var(--danger)]   bg-[rgba(238,0,0,0.1)]   border-[rgba(238,0,0,0.2)]',
  warning: 'text-[var(--warning)]  bg-[rgba(245,166,35,0.1)] border-[rgba(245,166,35,0.2)]',
  info:    'text-[var(--text-muted)] bg-[var(--bg-elevated)] border-[var(--border-faint)]',
};

export function ArchitectureTab() {
  const [config, setConfig] = useState<ArchitectureConfig>({ rules: [] });
  const [loading, setLoading] = useState(true);
  const [editTarget, setEditTarget] = useState<Partial<ArchRule> & { id?: string } | null>(null);

  const reload = useCallback(() => {
    window.api.architecture.getConfig()
      .then(setConfig)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    reload();
    const unsub = window.api.architecture.onChanged(setConfig);
    return unsub;
  }, [reload]);

  const handleSave = useCallback(async (rule: ArchRule) => {
    const next: ArchitectureConfig = {
      rules: config.rules.some((r) => r.id === rule.id)
        ? config.rules.map((r) => r.id === rule.id ? rule : r)
        : [...config.rules, rule]
    };
    await window.api.architecture.setConfig(next);
    setEditTarget(null);
  }, [config]);

  const handleDelete = useCallback(async (id: string) => {
    const next: ArchitectureConfig = { rules: config.rules.filter((r) => r.id !== id) };
    await window.api.architecture.setConfig(next);
  }, [config]);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-[12px] text-text-tertiary">
        Loading…
      </div>
    );
  }

  return (
    <div className="relative h-full overflow-y-auto">
      {editTarget && (
        <EditModal
          rule={editTarget}
          onSave={handleSave}
          onCancel={() => setEditTarget(null)}
        />
      )}

      <div className="mx-auto w-full max-w-[680px] px-5 py-5">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-[22px] font-medium tracking-[-0.02em] text-text-primary">
              Architecture
            </h2>
            <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
              Workspace-level constraints stored in{' '}
              <span className="font-mono text-[12px] text-text-secondary">.vellum/architecture.yaml</span>.
              Violations surface in the diff overlay before any write is applied.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setEditTarget(emptyRule())}
            className="vlm-cta shrink-0"
          >
            <Plus size={12} />
            New rule
          </button>
        </div>

        {config.rules.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border-faint py-10 text-center">
            <p className="text-[12.5px] text-text-tertiary">No rules defined.</p>
            <p className="text-[11.5px] text-text-muted">
              Add a rule to enforce layer boundaries, naming conventions, or import constraints.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {config.rules.map((rule) => (
              <div
                key={rule.id}
                className="vlm-surface-card flex items-start gap-3 px-3.5 py-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[12px] font-semibold text-text-primary">
                      {rule.id}
                    </span>
                    <span className="rounded border px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase tracking-[0.1em] text-text-muted border-border-faint bg-bg-elevated">
                      {rule.kind}
                    </span>
                    <span
                      className={cn(
                        'rounded border px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase tracking-[0.1em]',
                        SEVERITY_COLORS[rule.severity]
                      )}
                    >
                      {rule.severity}
                    </span>
                  </div>
                  {rule.description && (
                    <p className="mt-1 text-[12px] text-text-secondary leading-snug">
                      {rule.description}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setEditTarget(rule)}
                    className="grid h-6 w-6 place-items-center rounded text-text-muted hover:bg-bg-elevated hover:text-text-primary transition-colors"
                    title="Edit"
                    aria-label={`Edit rule: ${rule.id}`}
                  >
                    <Pencil size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(rule.id)}
                    className="grid h-6 w-6 place-items-center rounded text-text-muted hover:bg-[rgba(238,0,0,0.1)] hover:text-[var(--danger)] transition-colors"
                    title="Delete"
                    aria-label={`Delete rule: ${rule.id}`}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
