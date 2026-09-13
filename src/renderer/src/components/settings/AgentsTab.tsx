import { useEffect, useState } from 'react';
import { Select } from '@/components/Select';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { SettingsDialogPortal } from './SettingsDialogPortal';
import { toast } from '@/lib/toast';
import type { AgentDef, AgentSavePayload } from '@shared/types';
import { t } from '@/i18n';

/* ── Source badge ────────────────────────────────────────────────── */

type AgentSource = AgentDef['source'];

const SOURCE_LABELS: Record<AgentSource, string> = {
  builtin: 'built-in',
  user: 'user',
  project: 'project',
};

function SourceBadge({ source }: { source: AgentSource }) {
  return (
    <span
      className={cn(
        'vlm-skill-source-badge',
        source === 'builtin' ? 'is-builtin' : source === 'project' ? 'is-workspace' : 'is-user'
      )}
    >
      {SOURCE_LABELS[source]}
    </span>
  );
}

/* ── Mode badge ──────────────────────────────────────────────────── */

function ModeBadge({ mode }: { mode: string }) {
  return (
    <span className="vlm-skill-frontmatter-chip font-mono">{mode}</span>
  );
}

/* ── Inline editor ───────────────────────────────────────────────── */

// The modes a subagent may run in — the same three the composer offers, and
// the list is now short enough that there is nothing to keep in sync.
const MODES = ['agent', 'design', 'ask'];

interface EditorDraft {
  name: string;
  description: string;
  mode: string;
  tools: string;
  model: string;
  instructions: string;
  scope: 'project' | 'user';
}

function makeEmptyDraft(): EditorDraft {
  return { name: '', description: '', mode: 'agent', tools: '', model: 'inherit', instructions: '', scope: 'project' };
}

function draftFromDef(def: AgentDef): EditorDraft {
  return {
    name: def.name,
    description: def.description,
    mode: def.mode,
    tools: def.tools.join(', '),
    model: def.model,
    instructions: def.instructions,
    scope: def.source === 'user' ? 'user' : 'project',
  };
}

function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <span className="vlm-mono-caps">{label}</span>
      {children}
    </div>
  );
}

interface InlineEditorProps {
  initial?: AgentDef;
  onSave: (payload: AgentSavePayload) => Promise<void>;
  onCancel: () => void;
}

function InlineEditor({ initial, onSave, onCancel }: InlineEditorProps) {
  const [draft, setDraft] = useState<EditorDraft>(
    initial ? draftFromDef(initial) : makeEmptyDraft()
  );
  const [saving, setSaving] = useState(false);

  const set = <K extends keyof EditorDraft>(k: K, v: EditorDraft[K]): void =>
    setDraft((d) => ({ ...d, [k]: v }));

  const handleSave = async (): Promise<void> => {
    if (!draft.name.trim()) return;
    setSaving(true);
    try {
      await onSave({
        name: draft.name.trim(),
        description: draft.description.trim(),
        mode: draft.mode,
        tools: draft.tools,
        model: draft.model.trim() || 'inherit',
        instructions: draft.instructions,
        scope: draft.scope,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsDialogPortal>
      <div
        className="vlm-settings-dialog-backdrop"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onCancel();
        }}
      >
        <div
          className="vlm-settings-dialog"
          style={{ width: 560, maxHeight: '88vh', overflowY: 'auto' }}
        >
          {/* Header */}
          <div className="flex items-center justify-between">
            <h2 className="font-display text-[13.5px] font-semibold tracking-[-0.01em] text-text-primary">
              {initial ? t('agentstab.editAgent') : t('agentstab.newAgent')}
            </h2>
            <button
              type="button"
              onClick={onCancel}
              className="ml-auto grid h-6 w-6 place-items-center rounded text-text-tertiary hover:bg-bg-elevated hover:text-text-primary"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Fields */}
          <div className="flex flex-col gap-3">
            {/* Name */}
            <Field label={t('agentstab.name')}>
              <input
                type="text"
                value={draft.name}
                onChange={(e) => set('name', e.target.value)}
                placeholder={t('agentstab.namePlaceholder')}
                className="vlm-settings-input"
              />
            </Field>

            {/* Description */}
            <Field label={t('common.description')}>
              <input
                type="text"
                value={draft.description}
                onChange={(e) => set('description', e.target.value)}
                placeholder={t('agentstab.descPlaceholder')}
                className="vlm-settings-input"
              />
            </Field>

            {/* Mode + Model row */}
            <div className="flex gap-3">
              <Field label={t('agentstab.mode')} className="flex-1">
                <Select value={draft.mode} onChange={(v) => set('mode', v)} options={MODES.map((m) => ({ value: m, label: m }))} className="w-full" />
              </Field>

              <Field label={t('agentstab.model')} className="flex-1">
                <input
                  type="text"
                  value={draft.model}
                  onChange={(e) => set('model', e.target.value)}
                  placeholder={t('agentstab.inherit')}
                  className="vlm-settings-input"
                />
              </Field>
            </div>

            {/* Tools */}
            <Field label={t('agentstab.tools')}>
              <input
                type="text"
                value={draft.tools}
                onChange={(e) => set('tools', e.target.value)}
                placeholder={t('agentstab.toolsPlaceholder')}
                className="vlm-settings-input font-mono text-[11.5px]"
              />
            </Field>

            {/* Scope */}
            <Field label={t('agentstab.scope')}>
              <Select
                value={draft.scope}
                onChange={(v) => set('scope', v as 'project' | 'user')}
                options={[{ value: 'project', label: t('agentstab.scopeProject') }, { value: 'user', label: t('agentstab.scopeUser') }]}
                className="w-full"
              />
            </Field>

            {/* Instructions */}
            <Field label={t('agentstab.instructions')}>
              <textarea
                value={draft.instructions}
                onChange={(e) => set('instructions', e.target.value)}
                rows={10}
                placeholder={t('agentstab.instructionsPlaceholder')}
                className="vlm-settings-input resize-none font-mono text-[12px] leading-relaxed"
              />
            </Field>
          </div>

          {/* Footer */}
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
              disabled={!draft.name.trim() || saving}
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

/* ── Agent card ──────────────────────────────────────────────────── */

interface AgentCardProps {
  def: AgentDef;
  onEdit: () => void;
  onDelete: () => void;
}

function AgentCard({ def, onEdit, onDelete }: AgentCardProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isBuiltin = def.source === 'builtin';

  const handleDelete = (): void => {
    if (isBuiltin) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      setTimeout(() => setConfirmDelete(false), 3000);
      return;
    }
    onDelete();
  };

  return (
    <article className="vlm-skill-card group">
      {/* Top row */}
      <div className="flex items-start gap-2.5">
        <SourceBadge source={def.source} />

        <div className="min-w-0 flex-1">
          <h3 className="truncate font-display text-[13px] font-semibold tracking-[-0.01em] text-text-primary">
            {def.name}
          </h3>
          {def.description && (
            <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-relaxed text-text-secondary">
              {def.description}
            </p>
          )}
        </div>

        {/* Hover actions */}
        <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
          {!isBuiltin && (
            <button
              type="button"
              onClick={onEdit}
              title={t('common.edit')}
              aria-label={t('common.edit')}
              className="grid h-6 w-6 place-items-center rounded text-text-muted hover:bg-bg-overlay hover:text-text-primary"
            >
              <Pencil className="h-3 w-3" />
            </button>
          )}
          {!isBuiltin && (
            <button
              type="button"
              onClick={handleDelete}
              className={cn(
                'grid h-6 w-6 place-items-center rounded text-text-muted transition-colors',
                confirmDelete
                  ? 'bg-danger/10 text-danger'
                  : 'hover:bg-bg-overlay hover:text-danger'
              )}
              title={confirmDelete ? t('agentstab.confirmDeleteHint') : t('common.delete')}
              aria-label={confirmDelete ? t('agentstab.confirmDeleteHint') : t('common.delete')}
            >
              <Trash2 className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Chips: mode + tools count + model */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <ModeBadge mode={def.mode} />
        {def.tools.length > 0 && (
          <span className="vlm-skill-frontmatter-chip font-mono">
            {t('agentstab.toolCount', { count: def.tools.length })}
          </span>
        )}
        {def.model && def.model !== 'inherit' && (
          <span className="vlm-skill-frontmatter-chip font-mono">{def.model}</span>
        )}
      </div>
    </article>
  );
}

/* ── Source group ────────────────────────────────────────────────── */

function SourceGroup({ label, defs, onEdit, onDelete }: {
  label: string;
  defs: AgentDef[];
  onEdit: (def: AgentDef) => void;
  onDelete: (name: string) => void;
}) {
  if (defs.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline gap-3">
        <span className="vlm-mono-caps !text-text-muted">{label}</span>
        <div className="h-px flex-1 bg-border-faint" />
      </div>
      {defs.map((d) => (
        <AgentCard
          key={d.name}
          def={d}
          onEdit={() => onEdit(d)}
          onDelete={() => onDelete(d.name)}
        />
      ))}
    </div>
  );
}

/* ── Main export ─────────────────────────────────────────────────── */

export function AgentsTab() {
  const [defs, setDefs] = useState<AgentDef[] | null>(null);
  const [editing, setEditing] = useState<AgentDef | null | 'new'>(null);

  useEffect(() => {
    void window.api.agents.list().then(setDefs);
    const unsub = window.api.agents.onChanged(setDefs);
    return unsub;
  }, []);

  const handleSave = async (payload: AgentSavePayload): Promise<void> => {
    const res = await window.api.agents.save(payload);
    if (res.ok) {
      toast.success(t('agentstab.savedToast', { name: payload.name }));
      setEditing(null);
    } else {
      toast.error(res.error ?? t('agentstab.saveFailed'));
    }
  };

  const handleDelete = async (name: string): Promise<void> => {
    // Optimistic UI
    setDefs((prev) => prev?.filter((d) => d.name !== name) ?? prev);
    const res = await window.api.agents.delete(name);
    if (!res.ok) {
      toast.error(res.error ?? t('agentstab.deleteFailed'));
      // Re-fetch on error
      void window.api.agents.list().then(setDefs);
    } else {
      toast.info(t('agentstab.deletedToast', { name }));
    }
  };

  const builtin = defs?.filter((d) => d.source === 'builtin') ?? [];
  const user = defs?.filter((d) => d.source === 'user') ?? [];
  const project = defs?.filter((d) => d.source === 'project') ?? [];
  const total = defs?.length ?? 0;

  return (
    <div className="relative flex h-full flex-col overflow-hidden">
      {/* Header */}
      <div className="shrink-0 border-b border-border-faint px-5 py-4">
        <div className="flex items-baseline gap-3">
          <h2 className="vlm-mono-caps !text-text-secondary">{t('agentstab.title')}</h2>
          {defs !== null && (
            <span className="font-mono text-[10.5px] text-text-muted">
              {t('agentstab.agentCount', { count: total })}
            </span>
          )}
          <div className="h-px flex-1 bg-border-faint" />
          <button
            type="button"
            onClick={() => setEditing('new')}
            className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1 font-mono text-[10.5px] text-text-tertiary transition-colors hover:border-border-strong hover:text-text-primary"
          >
            <Plus className="h-3 w-3" />
            {t('agentstab.newAgent')}
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-5 py-4">
        {defs === null ? (
          <div className="flex h-full items-center justify-center">
            <span className="font-mono text-[11px] text-text-muted">{t('common.loading')}</span>
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            <SourceGroup label={t('agentstab.srcProject')} defs={project} onEdit={setEditing} onDelete={handleDelete} />
            <SourceGroup label={t('agentstab.srcUser')} defs={user} onEdit={setEditing} onDelete={handleDelete} />
            <SourceGroup label={t('agentstab.srcBuiltin')} defs={builtin} onEdit={() => {}} onDelete={() => {}} />
          </div>
        )}
      </div>

      {/* Inline editor modal */}
      {editing !== null && (
        <InlineEditor
          initial={editing === 'new' ? undefined : editing}
          onSave={handleSave}
          onCancel={() => setEditing(null)}
        />
      )}
    </div>
  );
}
