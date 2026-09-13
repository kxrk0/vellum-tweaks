import { useEffect, useState } from 'react';
import { Select } from '@/components/Select';
import { Pin, Pencil, Trash2, X, Check } from 'lucide-react';
import { cn } from '@/lib/cn';
import { SettingsDialogPortal } from './SettingsDialogPortal';
import { Toggle } from './SettingsRow';
import type { MemoryEntry, MemoryIndex, MemoryType } from '@shared/types';
import { t, type TranslationKey } from '@/i18n';

/* Relative time — "3 hours ago", "2 days ago", etc. */
function relativeTime(ms: number): string {
  const delta = Date.now() - ms;
  const s = Math.floor(delta / 1000);
  if (s < 60) return t('time.justNow');
  const m = Math.floor(s / 60);
  if (m < 60) return t('time.minutesAgo', { count: m });
  const h = Math.floor(m / 60);
  if (h < 24) return t('time.hoursAgo', { count: h });
  const d = Math.floor(h / 24);
  if (d < 30) return t('time.daysAgo', { count: d });
  const mo = Math.floor(d / 30);
  return t('time.monthsAgo', { count: mo });
}

/* Color / style per type — charcoal palette only, differentiated by
   text weight and badge fill opacity, not hue. */
const TYPE_META: Record<MemoryType, { label: TranslationKey; fontWeight: string; bgOpacity: string }> = {
  user:      { label: 'memtab.typeUser',      fontWeight: 'font-semibold',  bgOpacity: 'bg-text-primary/10' },
  feedback:  { label: 'memtab.typeFeedback',  fontWeight: 'font-medium',    bgOpacity: 'bg-text-secondary/10' },
  project:   { label: 'memtab.typeProject',   fontWeight: 'font-normal',    bgOpacity: 'bg-text-tertiary/10' },
  reference: { label: 'memtab.typeReference', fontWeight: 'font-light',     bgOpacity: 'bg-text-muted/10' },
};

const ALL_TYPES: MemoryType[] = ['user', 'feedback', 'project', 'reference'];

/* ── Edit modal ─────────────────────────────────────────────────── */

interface EditModalProps {
  entry: Partial<MemoryEntry> & { id?: string };
  onSave: (entry: Omit<MemoryEntry, 'createdAt' | 'updatedAt'>) => Promise<void>;
  onCancel: () => void;
}

function EditModal({ entry, onSave, onCancel }: EditModalProps) {
  const [name, setName] = useState(entry.name ?? '');
  const [description, setDescription] = useState(entry.description ?? '');
  const [type, setType] = useState<MemoryType>(entry.type ?? 'user');
  const [pinned, setPinned] = useState(entry.pinned ?? false);
  const [body, setBody] = useState(entry.body ?? '');
  const [saving, setSaving] = useState(false);

  const isNew = !entry.id;
  const slug = (id: string) =>
    id || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `entry-${Date.now()}`;

  const handleSave = async (): Promise<void> => {
    if (!name.trim()) return;
    setSaving(true);
    try {
      await onSave({
        id: slug(entry.id ?? ''),
        name: name.trim(),
        description: description.trim(),
        type,
        body,
        pinned,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    /* The card is NOT a .vlm-surface-card: inside the settings modal that
       class is deliberately transparent, because its other users are rows
       sitting on the pane. A dialog borrowing it was see-through, and the
       search field and the empty state behind it read straight through the
       form (user screenshot 2026-09-13). */
    <SettingsDialogPortal>
      <div
        className="vlm-settings-dialog-backdrop"
        onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}
      >
        <div className="vlm-settings-dialog vlm-settings-dialog--framed" role="dialog" aria-modal="true">
          <header className="vlm-settings-dialog-head">
            <h2 className="vlm-settings-dialog-title">
              {isNew ? t('memtab.new') : t('memtab.edit')}
            </h2>
            <button
              type="button"
              onClick={onCancel}
              aria-label={t('memtab.closeDialog')}
              className="vlm-settings-dialog-x"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </header>

          <div className="vlm-settings-dialog-body">
            <Field label={t('common.name')}>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('memtab.namePlaceholder')}
                className="vlm-settings-input"
                autoFocus
              />
            </Field>

            <Field label={t('common.description')}>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('memtab.descPlaceholder')}
                className="vlm-settings-input"
              />
            </Field>

            <Field label={t('memtab.type')}>
              <Select
                value={type}
                onChange={(v) => setType(v as MemoryType)}
                options={ALL_TYPES.map((ty) => ({ value: ty, label: t(TYPE_META[ty].label) }))}
                className="w-full"
              />
            </Field>

            {/* Pinned is a state, not a field: a 32px square button under its own
                caps label, beside a full-width select, read as a broken control. */}
            <button
              type="button"
              onClick={() => setPinned((p) => !p)}
              aria-pressed={pinned}
              className={cn('vlm-settings-dialog-pin', pinned && 'is-on')}
            >
              <Pin className={cn('h-3.5 w-3.5 shrink-0', pinned && 'fill-current')} />
              <span className="flex-1 text-left">{t('memtab.pinned')}</span>
              <Toggle checked={pinned} onChange={setPinned} />
            </button>

            <Field label={t('memtab.body')}>
              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                rows={8}
                placeholder={t('memtab.bodyPlaceholder')}
                className="vlm-settings-input resize-y font-mono text-[12px] leading-relaxed"
              />
            </Field>
          </div>

          <footer className="vlm-settings-dialog-foot">
            <button
              type="button"
              onClick={onCancel}
              className="h-8 rounded-lg border border-border-faint px-3 text-[12px] text-text-tertiary transition-colors hover:border-border-default hover:text-text-primary"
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
          </footer>
        </div>
      </div>
    </SettingsDialogPortal>
  );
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
    <div className={cn('vlm-settings-field', className)}>
      <span className="vlm-settings-field-label">{label}</span>
      {children}
    </div>
  );
}

/* ── Memory card ─────────────────────────────────────────────────── */

interface MemoryCardProps {
  entry: MemoryIndex['entries'][number];
  onEdit: () => void;
  onPin: () => void;
  onDelete: () => void;
}

function MemoryCard({ entry, onEdit, onPin, onDelete }: MemoryCardProps) {
  const meta = TYPE_META[entry.type];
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
    <article className="vlm-memory-card group">
      {/* Top row: type badge + pin */}
      <div className="flex items-start justify-between gap-2">
        <span className={cn('vlm-memory-type-badge', meta.bgOpacity, meta.fontWeight)}>
          {t(meta.label)}
        </span>
        {entry.pinned && (
          <Pin
            aria-label={t('memtab.pinned')}
            className="h-3 w-3 shrink-0 fill-current text-text-muted"
          />
        )}
      </div>

      {/* Name */}
      <p className="mt-2 text-[13px] font-semibold leading-tight tracking-[-0.01em] text-text-primary">
        {entry.name}
      </p>

      {/* Description */}
      <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-text-secondary">
        {entry.description || <span className="italic text-text-muted">{t('memtab.noDesc')}</span>}
      </p>

      {/* Footer */}
      <div className="mt-3 flex items-end justify-between">
        <span className="font-mono text-[10px] text-text-muted">
          {relativeTime(entry.updatedAt)}
        </span>

        {/* Hover actions */}
        <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
          <button
            type="button"
            onClick={onPin}
            title={entry.pinned ? t('memtab.unpin') : t('memtab.pin')}
            aria-label={entry.pinned ? t('memtab.unpin') : t('memtab.pin')}
            className="grid h-6 w-6 place-items-center rounded text-text-muted hover:bg-bg-overlay hover:text-text-primary"
          >
            <Pin className={cn('h-3 w-3', entry.pinned && 'fill-current')} />
          </button>
          <button
            type="button"
            onClick={onEdit}
            aria-label={t('common.edit')}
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
            aria-label={confirmDelete ? t('memtab.confirmDelete') : t('common.delete')}
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>
    </article>
  );
}

/* ── Main export ──────────────────────────────────────────────────── */

export function MemoryTab() {
  const [index, setIndex] = useState<MemoryIndex | null>(null);
  const [activeTypes, setActiveTypes] = useState<Set<MemoryType>>(
    new Set(ALL_TYPES)
  );
  const [query, setQuery] = useState('');
  const [editingEntry, setEditingEntry] = useState<
    (Partial<MemoryEntry> & { id?: string }) | null
  >(null);

  /* Load + subscribe */
  useEffect(() => {
    window.api.memory.list().then(setIndex);
    const unsub = window.api.memory.onChanged(setIndex);
    return unsub;
  }, []);

  const toggleType = (t: MemoryType): void => {
    setActiveTypes((prev) => {
      const next = new Set(prev);
      if (next.has(t)) {
        if (next.size === 1) return prev; // always keep at least one
        next.delete(t);
      } else {
        next.add(t);
      }
      return next;
    });
  };

  const handleSave = async (
    entry: Omit<MemoryEntry, 'createdAt' | 'updatedAt'>
  ): Promise<void> => {
    await window.api.memory.save(entry);
    setEditingEntry(null);
  };

  const handlePin = async (id: string): Promise<void> => {
    const full = await window.api.memory.get(id);
    if (!full) return;
    await window.api.memory.save({ ...full, pinned: !full.pinned });
  };

  const handleDelete = async (id: string): Promise<void> => {
    // Optimistic remove
    setIndex((prev) =>
      prev ? { ...prev, entries: prev.entries.filter((e) => e.id !== id) } : prev
    );
    await window.api.memory.delete(id);
  };

  const handleEditClick = async (id: string): Promise<void> => {
    const full = await window.api.memory.get(id);
    if (full) setEditingEntry(full);
  };

  const filtered = (() => {
    if (!index) return [];
    const q = query.trim().toLowerCase();
    return index.entries.filter((e) => {
      if (!activeTypes.has(e.type)) return false;
      if (!q) return true;
      if (e.name.toLowerCase().includes(q)) return true;
      if (e.description?.toLowerCase().includes(q)) return true;
      return false;
    });
  })();
  const pinnedCount = index?.entries.filter((e) => e.pinned).length ?? 0;
  const totalCount = index?.entries.length ?? 0;

  return (
    <div className="relative flex h-full flex-col overflow-hidden">
      {/* Header */}
      <div className="shrink-0 border-b border-border-faint px-5 py-4">
        <div className="flex items-baseline gap-3">
          <h2 className="vlm-mono-caps !text-text-secondary">{t('memtab.title')}</h2>
          {index && (
            <span className="font-mono text-[10.5px] text-text-muted">
              {t('memtab.entries', { count: totalCount })}
              {pinnedCount > 0 && ` · ${t('memtab.pinnedCount', { count: pinnedCount })}`}
            </span>
          )}
          <div className="h-px flex-1 bg-border-faint" />
          <button
            type="button"
            onClick={() => setEditingEntry({})}
            className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1 font-mono text-[10.5px] text-text-tertiary transition-colors hover:border-border-strong hover:text-text-primary"
          >
            {t('memtab.newEntry')}
          </button>
        </div>

        {/* Search input */}
        <div className="mt-3">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('memtab.searchPlaceholder')}
            className="vlm-focus-ring h-7 w-full rounded-md border border-border-faint bg-bg-elevated px-3 text-[12px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-default"
          />
        </div>

        {/* Type filter chips */}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {ALL_TYPES.map((ty) => {
            const meta = TYPE_META[ty];
            const active = activeTypes.has(ty);
            return (
              <button
                key={ty}
                type="button"
                onClick={() => toggleType(ty)}
                className={cn(
                  'vlm-memory-type-chip',
                  active ? 'is-active' : 'is-inactive'
                )}
              >
                {t(meta.label)}
              </button>
            );
          })}
          {(query.trim() || activeTypes.size !== ALL_TYPES.length) && (
            <span className="ml-auto font-mono text-[10px] tabular-nums text-text-muted">
              {filtered.length} / {totalCount}
            </span>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-5 py-4">
        {!index ? (
          <div className="flex h-full items-center justify-center">
            <span className="font-mono text-[11px] text-text-muted">{t('common.loading')}</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <p className="max-w-[260px] text-center text-[12px] leading-relaxed text-text-muted">
              {totalCount === 0
                ? t('memtab.emptyAll')
                : t('memtab.emptyFiltered')}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {filtered.map((entry) => (
              <MemoryCard
                key={entry.id}
                entry={entry}
                onEdit={() => handleEditClick(entry.id)}
                onPin={() => handlePin(entry.id)}
                onDelete={() => handleDelete(entry.id)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Edit modal */}
      {editingEntry !== null && (
        <EditModal
          entry={editingEntry}
          onSave={handleSave}
          onCancel={() => setEditingEntry(null)}
        />
      )}
    </div>
  );
}
