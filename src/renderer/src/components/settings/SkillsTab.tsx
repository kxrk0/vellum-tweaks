import { useEffect, useState } from 'react';
import { Select } from '@/components/Select';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Pencil,
  Plus,
  Trash2,
  X,
  Zap
} from 'lucide-react';
import { cn } from '@/lib/cn';
import { SettingsDialogPortal } from './SettingsDialogPortal';
import type { SkillSummary, SkillEntry, SkillFrontmatter, SkillArgumentDef } from '@shared/types';
import { t, type TranslationKey } from '@/i18n';

/* ── Source filter chips ─────────────────────────────────────────── */

type SourceFilter = 'all' | 'built-in' | 'user' | 'workspace';

const SOURCE_FILTERS: { id: SourceFilter; label: TranslationKey }[] = [
  { id: 'all',       label: 'skillstab.filterAll' },
  { id: 'built-in',  label: 'skillstab.filterBuiltIn' },
  { id: 'user',      label: 'skillstab.filterUser' },
  { id: 'workspace', label: 'skillstab.filterWorkspace' },
];

/* ── Field wrapper ───────────────────────────────────────────────── */

function ModalField({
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

/* ── Frontmatter section (collapsible) ───────────────────────────── */

interface FrontmatterDraft {
  pathsRaw: string;
  disableModelInvocation: boolean;
  allowedToolsRaw: string;
  context: '' | 'fork';
  model: string;
  effort: '' | 'low' | 'medium' | 'high';
  args: SkillArgumentDef[];
}

function makeFrontmatterDraft(fm?: SkillFrontmatter): FrontmatterDraft {
  if (!fm) {
    return {
      pathsRaw: '',
      disableModelInvocation: false,
      allowedToolsRaw: '',
      context: '',
      model: '',
      effort: '',
      args: [],
    };
  }
  return {
    pathsRaw: (fm.paths ?? []).join('\n'),
    disableModelInvocation: fm['disable-model-invocation'] ?? false,
    allowedToolsRaw: (fm['allowed-tools'] ?? []).join(', '),
    context: fm.context === 'fork' ? 'fork' : '',
    model: fm.model ?? '',
    effort: fm.effort ?? '',
    args: fm.arguments ?? [],
  };
}

function FrontmatterPanel({
  draft,
  onChange,
}: {
  draft: FrontmatterDraft;
  onChange: (d: FrontmatterDraft) => void;
}) {
  const [open, setOpen] = useState(false);

  const setField = <K extends keyof FrontmatterDraft>(k: K, v: FrontmatterDraft[K]): void => {
    onChange({ ...draft, [k]: v });
  };

  const addArg = (): void => {
    onChange({ ...draft, args: [...draft.args, { name: '', description: '', default: '' }] });
  };

  const updateArg = (i: number, field: keyof SkillArgumentDef, val: string): void => {
    const next = draft.args.map((a, idx) => (idx === i ? { ...a, [field]: val } : a));
    onChange({ ...draft, args: next });
  };

  const removeArg = (i: number): void => {
    onChange({ ...draft, args: draft.args.filter((_, idx) => idx !== i) });
  };

  return (
    <div className="rounded-lg border border-border-faint overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left transition-colors hover:bg-bg-elevated"
      >
        {open ? (
          <ChevronDown className="h-3 w-3 shrink-0 text-text-muted" />
        ) : (
          <ChevronRight className="h-3 w-3 shrink-0 text-text-muted" />
        )}
        <span className="vlm-mono-caps">{t('skillstab.frontmatter')}</span>
        {/* Quick-summary chips when collapsed */}
        {!open && (
          <div className="ml-2 flex flex-wrap gap-1">
            {draft.pathsRaw.trim() && (
              <span className="vlm-skill-frontmatter-chip">paths</span>
            )}
            {draft.disableModelInvocation && (
              <span className="vlm-skill-frontmatter-chip">no-model</span>
            )}
            {draft.context === 'fork' && (
              <span className="vlm-skill-frontmatter-chip">fork</span>
            )}
            {draft.model && (
              <span className="vlm-skill-frontmatter-chip">{draft.model}</span>
            )}
            {draft.effort && (
              <span className="vlm-skill-frontmatter-chip">{draft.effort}</span>
            )}
            {draft.args.length > 0 && (
              <span className="vlm-skill-frontmatter-chip">{draft.args.length} args</span>
            )}
          </div>
        )}
      </button>

      {open && (
        <div className="flex flex-col gap-3 border-t border-border-faint px-3 py-3">
          {/* Paths */}
          <ModalField label={t('rulestab.paths')}>
            <textarea
              value={draft.pathsRaw}
              onChange={(e) => setField('pathsRaw', e.target.value)}
              rows={3}
              placeholder={'src/**/*.ts\n*.json'}
              className="vlm-settings-input resize-none font-mono text-[12px] leading-relaxed"
            />
          </ModalField>

          {/* Row: disable-model-invocation + context */}
          <div className="flex gap-3">
            <ModalField label={t('skillstab.context')} className="flex-1">
              <Select
                value={draft.context}
                onChange={(v) => setField('context', v as '' | 'fork')}
                options={[{ value: '', label: 'inline (default)' }, { value: 'fork', label: 'fork (subagent)' }]}
                className="w-full"
              />
            </ModalField>

            <ModalField label={t('skillstab.effort')} className="flex-1">
              <Select
                value={draft.effort}
                onChange={(v) => setField('effort', v as FrontmatterDraft['effort'])}
                options={[{ value: '', label: 'default' }, { value: 'low', label: 'low' }, { value: 'medium', label: 'medium' }, { value: 'high', label: 'high' }]}
                className="w-full"
              />
            </ModalField>
          </div>

          {/* Model */}
          <ModalField label={t('skillstab.modelOverride')}>
            <input
              type="text"
              value={draft.model}
              onChange={(e) => setField('model', e.target.value)}
              placeholder="e.g. claude-opus-4-8"
              className="vlm-settings-input"
            />
          </ModalField>

          {/* Allowed tools */}
          <ModalField label={t('skillstab.allowedTools')}>
            <input
              type="text"
              value={draft.allowedToolsRaw}
              onChange={(e) => setField('allowedToolsRaw', e.target.value)}
              placeholder="read_file, write_file"
              className="vlm-settings-input"
            />
          </ModalField>

          {/* Disable model invocation toggle */}
          <div className="flex items-center justify-between py-0.5">
            <div className="flex flex-col gap-0.5">
              <span className="text-[12.5px] text-text-secondary">{t('skillstab.disableModel')}</span>
              <span className="text-[11px] text-text-muted">
                {t('skillstab.disableModelDesc')}
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={draft.disableModelInvocation}
              onClick={() => setField('disableModelInvocation', !draft.disableModelInvocation)}
              className={cn(
                'relative h-5 w-9 shrink-0 rounded-full transition-colors duration-150',
                draft.disableModelInvocation
                  ? 'bg-text-primary'
                  : 'border border-border-strong bg-bg-overlay'
              )}
            >
              <span
                className={cn(
                  'absolute top-0.5 h-4 w-4 rounded-full bg-bg-base shadow transition-transform duration-150',
                  draft.disableModelInvocation ? 'translate-x-4' : 'translate-x-0.5'
                )}
              />
            </button>
          </div>

          {/* Arguments */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="vlm-mono-caps">{t('skillstab.arguments')}</span>
              <button
                type="button"
                onClick={addArg}
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[10px] text-text-tertiary hover:bg-bg-elevated hover:text-text-primary"
              >
                <Plus className="h-2.5 w-2.5" />
                {t('common.add')}
              </button>
            </div>
            {draft.args.length === 0 ? (
              <p className="text-[11.5px] italic text-text-muted">{t('skillstab.noArgs')}</p>
            ) : (
              <div className="flex flex-col gap-2">
                {draft.args.map((arg, i) => (
                  <div key={i} className="vlm-skill-arg-row">
                    <input
                      type="text"
                      value={arg.name}
                      onChange={(e) => updateArg(i, 'name', e.target.value)}
                      placeholder="name"
                      className="vlm-settings-input flex-1"
                    />
                    <input
                      type="text"
                      value={arg.description ?? ''}
                      onChange={(e) => updateArg(i, 'description', e.target.value)}
                      placeholder="description"
                      className="vlm-settings-input flex-[2]"
                    />
                    <input
                      type="text"
                      value={arg.default ?? ''}
                      onChange={(e) => updateArg(i, 'default', e.target.value)}
                      placeholder="default"
                      className="vlm-settings-input flex-1"
                    />
                    <button
                      type="button"
                      onClick={() => removeArg(i)}
                      className="grid h-8 w-8 shrink-0 place-items-center rounded text-text-muted hover:bg-bg-overlay hover:text-danger"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Edit modal ──────────────────────────────────────────────────── */

interface EditModalProps {
  skill: Partial<SkillEntry> & { id?: string };
  /** When true the skill is built-in: body and frontmatter are view-only. */
  viewOnly: boolean;
  onSave: (
    id: string,
    frontmatter: SkillFrontmatter,
    body: string
  ) => Promise<void>;
  onCancel: () => void;
}

function EditModal({ skill, viewOnly, onSave, onCancel }: EditModalProps) {
  const isNew = !skill.id;

  const [name, setName] = useState(skill.frontmatter?.name ?? skill.name ?? '');
  const [description, setDescription] = useState(
    skill.frontmatter?.description ?? skill.description ?? ''
  );
  const [body, setBody] = useState(skill.rawBody ?? '');
  const [fmDraft, setFmDraft] = useState<FrontmatterDraft>(() =>
    makeFrontmatterDraft(skill.frontmatter)
  );
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);

  const slugify = (s: string): string =>
    s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `skill-${Date.now()}`;

  const buildFrontmatter = (): SkillFrontmatter => ({
    name: name.trim(),
    description: description.trim(),
    paths: fmDraft.pathsRaw
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean),
    'disable-model-invocation': fmDraft.disableModelInvocation || undefined,
    'allowed-tools': fmDraft.allowedToolsRaw
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean),
    context: fmDraft.context === 'fork' ? 'fork' : undefined,
    model: fmDraft.model.trim() || undefined,
    effort: fmDraft.effort || undefined,
    arguments: fmDraft.args.filter((a) => a.name.trim()),
  });

  const handleSave = async (): Promise<void> => {
    if (!name.trim() || viewOnly) return;
    setSaving(true);
    try {
      const id = skill.id || slugify(name);
      await onSave(id, buildFrontmatter(), body);
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (): Promise<void> => {
    if (!skill.id) return;
    setTesting(true);
    setTestResult(null);
    try {
      const result = await window.api.skills.execute(skill.id, {});
      setTestResult(result || '(no output — model invocation dispatched)');
    } catch (err) {
      setTestResult(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setTesting(false);
    }
  };

  const handleShare = (): void => {
    const content = skill.rawBody ?? '';
    const encoded = btoa(unescape(encodeURIComponent(content)));
    const url = `vellum://skill-import#${encoded}`;
    void navigator.clipboard.writeText(url);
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
          style={{ width: 600, maxHeight: '90vh', overflow: 'auto' }}
        >
          {/* Header */}
          <div className="flex items-center justify-between">
            <h2 className="font-display text-[13.5px] font-semibold tracking-[-0.01em] text-text-primary">
              {viewOnly ? t('skillstab.view') : isNew ? t('skillstab.new') : t('skillstab.edit')}
            </h2>
            {viewOnly && (
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-text-muted">
                {t('skillstab.readOnly')}
              </span>
            )}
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
            <ModalField label={t('common.name')}>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={viewOnly}
                placeholder={t('skillstab.namePlaceholder')}
                className="vlm-settings-input"
              />
            </ModalField>

            <ModalField label={t('common.description')}>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                disabled={viewOnly}
                placeholder={t('memtab.descPlaceholder')}
                className="vlm-settings-input"
              />
            </ModalField>

            <FrontmatterPanel
              draft={fmDraft}
              onChange={viewOnly ? () => {} : setFmDraft}
            />

            <ModalField label={t('rulestab.body')}>
              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                readOnly={viewOnly}
                rows={12}
                placeholder={t('skillstab.bodyPlaceholder')}
                className="vlm-settings-input resize-none font-mono text-[12px] leading-relaxed"
              />
            </ModalField>
          </div>

          {/* Test result */}
          {testResult !== null && (
            <div className="rounded-md border border-border-faint bg-bg-elevated p-3">
              <span className="vlm-mono-caps mb-1 block">{t('skillstab.dryRun')}</span>
              <pre className="whitespace-pre-wrap font-mono text-[11.5px] leading-relaxed text-text-secondary">
                {testResult}
              </pre>
            </div>
          )}

          {/* Footer */}
          <div className="flex items-center gap-2">
            {/* Share button — user / workspace only */}
            {!isNew && skill.source !== 'built-in' && (
              <button
                type="button"
                onClick={handleShare}
                className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 font-mono text-[10.5px] text-text-tertiary transition-colors hover:border-border-strong hover:text-text-primary"
                title={t('skillstab.shareTitle')}
              >
                <Copy className="h-3 w-3" />
                {t('skillstab.share')}
              </button>
            )}

            {/* Test button — only for existing skills */}
            {!isNew && (
              <button
                type="button"
                onClick={handleTest}
                disabled={testing}
                className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 font-mono text-[10.5px] text-text-tertiary transition-colors hover:border-border-strong hover:text-text-primary"
              >
                <Zap className="h-3 w-3" />
                {testing ? t('skillstab.testing') : t('skillstab.test')}
              </button>
            )}

            <div className="flex-1" />

            <button
              type="button"
              onClick={onCancel}
              className="h-8 rounded-md border border-border px-3 text-[12px] text-text-tertiary hover:bg-bg-elevated hover:text-text-primary"
            >
              {t('common.cancel')}
            </button>
            {!viewOnly && (
              <button
                type="button"
                onClick={handleSave}
                disabled={!name.trim() || saving}
                className="vlm-cta h-8 px-3 text-[12px]"
              >
                {saving ? t('onbf.saving') : <><Check className="h-3.5 w-3.5" />{t('common.save')}</>}
              </button>
            )}
          </div>
        </div>
      </div>
    </SettingsDialogPortal>
  );
}

/* ── Skill card ──────────────────────────────────────────────────── */

interface SkillCardProps {
  skill: SkillSummary;
  onEdit: () => void;
  onDelete: () => void;
}

function SkillCard({ skill, onEdit, onDelete }: SkillCardProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isBuiltIn = skill.source === 'built-in';

  const handleDelete = (): void => {
    if (isBuiltIn) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      setTimeout(() => setConfirmDelete(false), 3000);
      return;
    }
    onDelete();
  };

  return (
    <article className="vlm-skill-card group">
      {/* Top row: source badge + name + hover actions */}
      <div className="flex items-start gap-2.5">
        <span
          className={cn(
            'vlm-skill-source-badge',
            isBuiltIn ? 'is-builtin' : skill.source === 'workspace' ? 'is-workspace' : 'is-user'
          )}
        >
          {skill.source}
        </span>

        <div className="min-w-0 flex-1">
          <h3 className="truncate font-display text-[13px] font-semibold tracking-[-0.01em] text-text-primary">
            {skill.name}
          </h3>
          {skill.description && (
            <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-relaxed text-text-secondary">
              {skill.description}
            </p>
          )}
        </div>

        {/* Hover actions */}
        <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
          <button
            type="button"
            onClick={onEdit}
            title={isBuiltIn ? t('skillstab.viewReadOnly') : t('common.edit')}
            aria-label={isBuiltIn ? t('skillstab.viewReadOnly') : t('common.edit')}
            className="grid h-6 w-6 place-items-center rounded text-text-muted hover:bg-bg-overlay hover:text-text-primary"
          >
            <Pencil className={cn('h-3 w-3', isBuiltIn && 'opacity-40')} />
          </button>
          {!isBuiltIn && (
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
              aria-label={confirmDelete ? t('memtab.confirmDelete') : t('common.delete')}
            >
              <Trash2 className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Frontmatter chips */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {skill.paths.length > 0 &&
          skill.paths.map((p) => (
            <span key={p} className="vlm-skill-frontmatter-chip">
              {p}
            </span>
          ))}
        {skill.disableModelInvocation && (
          <span className="vlm-skill-frontmatter-chip">no-model</span>
        )}
        {skill.hasArguments && (
          <span className="vlm-skill-frontmatter-chip">args</span>
        )}
      </div>
    </article>
  );
}

/* ── Main export ─────────────────────────────────────────────────── */

export function SkillsTab() {
  const [skills, setSkills] = useState<SkillSummary[] | null>(null);
  const [filter, setFilter] = useState<SourceFilter>('all');
  const [query, setQuery] = useState('');
  const [editingSkill, setEditingSkill] = useState<(Partial<SkillEntry> & { id?: string }) | null>(
    null
  );
  const [viewOnly, setViewOnly] = useState(false);

  /* Load + subscribe */
  useEffect(() => {
    window.api.skills.list().then(setSkills);
    const unsub = window.api.skills.onChanged(setSkills);
    return unsub;
  }, []);

  const handleEditClick = async (id: string, isBuiltIn: boolean): Promise<void> => {
    const full = await window.api.skills.get(id);
    if (full) {
      setViewOnly(isBuiltIn);
      setEditingSkill(full);
    }
  };

  const handleNewSkill = (): void => {
    setViewOnly(false);
    setEditingSkill({});
  };

  const handleSave = async (
    id: string,
    frontmatter: SkillFrontmatter,
    body: string
  ): Promise<void> => {
    await window.api.skills.save(id, frontmatter, body);
    setEditingSkill(null);
  };

  const handleDelete = async (id: string): Promise<void> => {
    setSkills((prev) => (prev ? prev.filter((s) => s.id !== id) : prev));
    await window.api.skills.delete(id);
  };

  const filtered = (() => {
    if (!skills) return [];
    const q = query.trim().toLowerCase();
    return skills.filter((s) => {
      if (filter !== 'all' && s.source !== filter) return false;
      if (!q) return true;
      if (s.id.toLowerCase().includes(q)) return true;
      if (s.name?.toLowerCase().includes(q)) return true;
      if (s.description?.toLowerCase().includes(q)) return true;
      return false;
    });
  })();

  const totalCount = skills?.length ?? 0;
  const filteredCount = filtered.length;

  return (
    <div className="relative flex h-full flex-col overflow-hidden">
      {/* Header */}
      <div className="shrink-0 border-b border-border-faint px-5 py-4">
        <div className="flex items-baseline gap-3">
          <h2 className="vlm-mono-caps !text-text-secondary">{t('skillstab.title')}</h2>
          {skills !== null && (
            <span className="font-mono text-[10.5px] text-text-muted">
              {filteredCount === totalCount
                ? t('skillstab.count', { count: totalCount })
                : `${filteredCount} / ${totalCount}`}
            </span>
          )}
          <div className="h-px flex-1 bg-border-faint" />
          <button
            type="button"
            onClick={handleNewSkill}
            className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1 font-mono text-[10.5px] text-text-tertiary transition-colors hover:border-border-strong hover:text-text-primary"
          >
            <Plus className="h-3 w-3" />
            {t('skillstab.new')}
          </button>
        </div>

        {/* Search input */}
        <div className="mt-3">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('skillstab.searchPlaceholder')}
            className="vlm-focus-ring h-7 w-full rounded-md border border-border-faint bg-bg-elevated px-3 text-[12px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-default"
          />
        </div>

        {/* Source filter chips */}
        <div className="mt-2 flex flex-wrap gap-1.5">
          {SOURCE_FILTERS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={cn(
                'vlm-memory-type-chip',
                filter === id ? 'is-active' : 'is-inactive'
              )}
            >
              {t(label)}
            </button>
          ))}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-5 py-4">
        {skills === null ? (
          <div className="flex h-full items-center justify-center">
            <span className="font-mono text-[11px] text-text-muted">{t('common.loading')}</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <p className="max-w-[300px] text-center text-[12px] leading-relaxed text-text-muted">
              {totalCount === 0 ? (
                <>
                  {t('skillstab.empty')}{' '}
                  <button
                    type="button"
                    onClick={handleNewSkill}
                    className="font-mono text-text-secondary underline-offset-2 hover:underline"
                  >
                    {t('skillstab.new')}
                  </button>{' '}
                  <span className="font-mono text-[11px] text-text-secondary">
                    ~/.vellum/skills/
                  </span>
                </>
              ) : (
                t('skillstab.emptyFiltered')
              )}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {filtered.map((skill) => (
              <SkillCard
                key={skill.id}
                skill={skill}
                onEdit={() => handleEditClick(skill.id, skill.source === 'built-in')}
                onDelete={() => handleDelete(skill.id)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Edit modal */}
      {editingSkill !== null && (
        <EditModal
          skill={editingSkill}
          viewOnly={viewOnly}
          onSave={handleSave}
          onCancel={() => setEditingSkill(null)}
        />
      )}
    </div>
  );
}
