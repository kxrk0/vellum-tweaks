import { useEffect, useState } from 'react';
import { Plus, Pencil, Trash2, X, Check } from 'lucide-react';
import { cn } from '@/lib/cn';
import { SettingsDialogPortal } from './SettingsDialogPortal';
import { t } from '@/i18n';
import type { RuleEntry } from '@shared/types';

/* ── Edit modal ─────────────────────────────────────────────────── */

interface EditModalProps {
  rule: Partial<RuleEntry> & { id?: string };
  onSave: (rule: Omit<RuleEntry, 'updatedAt' | 'active'>) => Promise<void>;
  onCancel: () => void;
}

function EditModal({ rule, onSave, onCancel }: EditModalProps) {
  const [name, setName] = useState(rule.name ?? '');
  const [description, setDescription] = useState(rule.description ?? '');
  const [pathsRaw, setPathsRaw] = useState(
    (rule.paths ?? []).join('\n')
  );
  const [body, setBody] = useState(rule.body ?? '');
  const [saving, setSaving] = useState(false);

  const isNew = !rule.id;
  const slugify = (s: string): string =>
    s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `rule-${Date.now()}`;

  const handleSave = async (): Promise<void> => {
    if (!name.trim()) return;
    setSaving(true);
    try {
      const paths = pathsRaw
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      await onSave({
        id: rule.id || slugify(name),
        name: name.trim(),
        description: description.trim(),
        paths,
        body,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsDialogPortal>
      <div
        className="vlm-settings-dialog-backdrop"
        onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}
      >
        <div
          className="vlm-settings-dialog"
          style={{ width: 500, maxHeight: '88vh', overflow: 'auto' }}
        >
          {/* Header */}
          <div className="flex items-center justify-between">
            <h2 className="font-display text-[13.5px] font-semibold tracking-[-0.01em] text-text-primary">
              {isNew ? t('rulestab.new') : t('rulestab.edit')}
            </h2>
            <button
              type="button"
              onClick={onCancel}
              aria-label={t('memtab.closeDialog')}
              className="grid h-6 w-6 place-items-center rounded text-text-tertiary hover:bg-bg-elevated hover:text-text-primary"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex flex-col gap-3">
            <ModalField label={t('common.name')}>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('rulestab.namePlaceholder')}
                className="vlm-settings-input"
              />
            </ModalField>

            <ModalField label={t('common.description')}>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('rulestab.descPlaceholder')}
                className="vlm-settings-input"
              />
            </ModalField>

            <ModalField label={t('rulestab.paths')}>
              <textarea
                value={pathsRaw}
                onChange={(e) => setPathsRaw(e.target.value)}
                rows={4}
                placeholder={'src/**/*.ts\n*.json'}
                className="vlm-settings-input resize-none font-mono text-[12px] leading-relaxed"
              />
            </ModalField>

            <ModalField label={t('rulestab.body')}>
              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                rows={10}
                placeholder={t('rulestab.bodyPlaceholder')}
                className="vlm-settings-input resize-none font-mono text-[12px] leading-relaxed"
              />
            </ModalField>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="h-8 rounded-md border border-border px-3 text-[12px] text-text-tertiary hover:bg-bg-elevated hover:text-text-primary"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={!name.trim() || saving}
              className="vlm-cta h-8 px-3 text-[12px]"
            >
              {saving ? t('onbf.saving') : <><Check className="h-3.5 w-3.5" />{t('common.save')}</>}
            </button>
          </div>
        </div>
      </div>
    </SettingsDialogPortal>
  );
}

function ModalField({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="vlm-mono-caps">{label}</span>
      {children}
    </div>
  );
}

/* ── Rule card ───────────────────────────────────────────────────── */

interface RuleCardProps {
  rule: RuleEntry;
  onEdit: () => void;
  onDelete: () => void;
}

function RuleCard({ rule, onEdit, onDelete }: RuleCardProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);

  const handleDelete = (): void => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      setTimeout(() => setConfirmDelete(false), 3000);
      return;
    }
    onDelete();
  };

  return (
    <article className="vlm-rule-card group">
      {/* Top: active indicator + name + actions */}
      <div className="flex items-start gap-3">
        {/* Active dot */}
        <span
          className={cn(
            'mt-[3px] h-2 w-2 shrink-0 rounded-full',
            rule.active
              ? 'bg-success shadow-[0_0_6px_rgba(80,227,194,0.55)]'
              : 'bg-border-strong'
          )}
          title={rule.active ? t('rulestab.active') : t('rulestab.inactive')}
        />

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate font-display text-[13px] font-semibold tracking-[-0.01em] text-text-primary">
              {rule.name}
            </h3>
          </div>
          {rule.description && (
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-text-secondary">
              {rule.description}
            </p>
          )}
        </div>

        {/* Hover actions */}
        <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
          <button
            type="button"
            onClick={onEdit}
            className="grid h-6 w-6 place-items-center rounded text-text-muted hover:bg-bg-overlay hover:text-text-primary"
          >
            <Pencil className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={handleDelete}
            className={cn(
              'grid h-6 w-6 place-items-center rounded text-text-muted transition-colors',
              confirmDelete
                ? 'bg-danger/10 text-danger'
                : 'hover:bg-bg-overlay hover:text-danger'
            )}
            title={confirmDelete ? t('memtab.confirmDelete') : t('common.delete')}
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Path chips */}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {rule.paths.length === 0 ? (
          <span className="font-mono text-[10px] italic text-text-muted">
            {t('rulestab.everywhere')}
          </span>
        ) : (
          rule.paths.map((p) => (
            <span key={p} className="vlm-rule-path-chip">
              {p}
            </span>
          ))
        )}
      </div>
    </article>
  );
}

/* ── Main export ──────────────────────────────────────────────────── */

export function RulesTab() {
  const [rules, setRules] = useState<RuleEntry[] | null>(null);
  const [editingRule, setEditingRule] = useState<
    (Partial<RuleEntry> & { id?: string }) | null
  >(null);

  useEffect(() => {
    window.api.rules.list().then(setRules);
    const unsub = window.api.rules.onChanged(setRules);
    return unsub;
  }, []);

  const handleSave = async (
    rule: Omit<RuleEntry, 'updatedAt' | 'active'>
  ): Promise<void> => {
    await window.api.rules.save(rule);
    setEditingRule(null);
  };

  const handleDelete = async (id: string): Promise<void> => {
    setRules((prev) => (prev ? prev.filter((r) => r.id !== id) : prev));
    await window.api.rules.delete(id);
  };

  const handleEditClick = async (id: string): Promise<void> => {
    const full = await window.api.rules.get(id);
    if (full) setEditingRule(full);
  };

  return (
    <div className="relative flex h-full flex-col overflow-hidden">
      {/* Header */}
      <div className="shrink-0 border-b border-border-faint px-5 py-4">
        <div className="flex items-baseline gap-3">
          <h2 className="vlm-mono-caps !text-text-secondary">{t('rulestab.title')}</h2>
          {rules !== null && (
            <span className="font-mono text-[10.5px] text-text-muted">
              {t('rulestab.count', { count: rules.length })}
            </span>
          )}
          <div className="h-px flex-1 bg-border-faint" />
          <button
            type="button"
            onClick={() => setEditingRule({})}
            className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1 font-mono text-[10.5px] text-text-tertiary transition-colors hover:border-border-strong hover:text-text-primary"
          >
            <Plus className="h-3 w-3" />
            {t('rulestab.new')}
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-5 py-4">
        {!rules ? (
          <div className="flex h-full items-center justify-center">
            <span className="font-mono text-[11px] text-text-muted">{t('common.loading')}</span>
          </div>
        ) : rules.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <p className="max-w-[300px] text-center text-[12px] leading-relaxed text-text-muted">
              {t('rulestab.empty')}{' '}
              <span className="font-mono text-[11px] text-text-secondary">.vellum/rules/</span>
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {rules.map((rule) => (
              <RuleCard
                key={rule.id}
                rule={rule}
                onEdit={() => handleEditClick(rule.id)}
                onDelete={() => handleDelete(rule.id)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Edit modal */}
      {editingRule !== null && (
        <EditModal
          rule={editingRule}
          onSave={handleSave}
          onCancel={() => setEditingRule(null)}
        />
      )}
    </div>
  );
}
