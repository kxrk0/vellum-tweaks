import { useEffect, useState } from 'react';
import { Pin, Pencil, Trash2, X, Check } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { MemoryEntry, MemoryIndex, MemoryType } from '@shared/types';

/* Relative time — "3 hours ago", "2 days ago", etc. */
function relativeTime(ms: number): string {
  const delta = Date.now() - ms;
  const s = Math.floor(delta / 1000);
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  const mo = Math.floor(d / 30);
  return `${mo}mo ago`;
}

/* Color / style per type — charcoal palette only, differentiated by
   text weight and badge fill opacity, not hue. */
const TYPE_META: Record<MemoryType, { label: string; fontWeight: string; bgOpacity: string }> = {
  user:      { label: 'User',      fontWeight: 'font-semibold',  bgOpacity: 'bg-text-primary/10' },
  feedback:  { label: 'Feedback',  fontWeight: 'font-medium',    bgOpacity: 'bg-text-secondary/10' },
  project:   { label: 'Project',   fontWeight: 'font-normal',    bgOpacity: 'bg-text-tertiary/10' },
  reference: { label: 'Reference', fontWeight: 'font-light',     bgOpacity: 'bg-text-muted/10' },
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
    /* Backdrop */
    <div
      className="absolute inset-0 z-50 flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,0.72)' }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}
    >
      <div
        className="vlm-surface-card relative flex flex-col gap-4 p-5"
        style={{ width: 480, maxHeight: '88vh', overflow: 'auto' }}
      >
        {/* Header */}
        <div className="flex items-center justify-between">
          <h2 className="font-display text-[13.5px] font-semibold tracking-[-0.01em] text-text-primary">
            {isNew ? 'New memory entry' : 'Edit memory entry'}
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

        {/* Fields */}
        <div className="flex flex-col gap-3">
          <Field label="Name">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Short title"
              className="vlm-settings-input"
            />
          </Field>

          <Field label="Description">
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="One-line summary"
              className="vlm-settings-input"
            />
          </Field>

          <div className="flex gap-3">
            <Field label="Type" className="flex-1">
              <select
                value={type}
                onChange={(e) => setType(e.target.value as MemoryType)}
                className="vlm-settings-input"
              >
                {ALL_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {TYPE_META[t].label}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Pinned" className="w-auto justify-center">
              <button
                type="button"
                onClick={() => setPinned((p) => !p)}
                aria-label={pinned ? 'Unpin this memory entry' : 'Pin this memory entry'}
                aria-pressed={pinned}
                className={cn(
                  'mt-0.5 grid h-8 w-8 place-items-center rounded-md border transition-colors',
                  pinned
                    ? 'border-border-strong bg-bg-elevated text-text-primary'
                    : 'border-border bg-bg-elevated text-text-muted hover:text-text-secondary'
                )}
              >
                <Pin className={cn('h-3.5 w-3.5', pinned && 'fill-current')} />
              </button>
            </Field>
          </div>

          <Field label="Body (markdown)">
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={10}
              placeholder="Full markdown content…"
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
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={!name.trim() || saving}
            className="vlm-cta h-8 px-3 text-[12px]"
          >
            {saving ? 'Saving…' : <><Check className="h-3.5 w-3.5" />Save</>}
          </button>
        </div>
      </div>
    </div>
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
    <div className={cn('flex flex-col gap-1', className)}>
      <span className="vlm-mono-caps">{label}</span>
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
          {meta.label}
        </span>
        {entry.pinned && (
          <Pin
            aria-label="Pinned"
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
        {entry.description || <span className="italic text-text-muted">No description</span>}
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
            title={entry.pinned ? 'Unpin' : 'Pin'}
            aria-label={entry.pinned ? `Unpin ${entry.name}` : `Pin ${entry.name}`}
            className="grid h-6 w-6 place-items-center rounded text-text-muted hover:bg-bg-overlay hover:text-text-primary"
          >
            <Pin className={cn('h-3 w-3', entry.pinned && 'fill-current')} />
          </button>
          <button
            type="button"
            onClick={onEdit}
            aria-label={`Edit ${entry.name}`}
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
            title={confirmDelete ? 'Click again to delete' : 'Delete'}
            aria-label={confirmDelete ? `Confirm delete ${entry.name}` : `Delete ${entry.name}`}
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
          <h2 className="vlm-mono-caps !text-text-secondary">Memory</h2>
          {index && (
            <span className="font-mono text-[10.5px] text-text-muted">
              {totalCount} {totalCount === 1 ? 'entry' : 'entries'}
              {pinnedCount > 0 && ` · ${pinnedCount} pinned`}
            </span>
          )}
          <div className="h-px flex-1 bg-border-faint" />
          <button
            type="button"
            onClick={() => setEditingEntry({})}
            className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1 font-mono text-[10.5px] text-text-tertiary transition-colors hover:border-border-strong hover:text-text-primary"
          >
            + New entry
          </button>
        </div>

        {/* Search input */}
        <div className="mt-3">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name or description…"
            className="vlm-focus-ring h-7 w-full rounded-md border border-border-faint bg-bg-elevated px-3 text-[12px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-default"
          />
        </div>

        {/* Type filter chips */}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {ALL_TYPES.map((t) => {
            const meta = TYPE_META[t];
            const active = activeTypes.has(t);
            return (
              <button
                key={t}
                type="button"
                onClick={() => toggleType(t)}
                className={cn(
                  'vlm-memory-type-chip',
                  active ? 'is-active' : 'is-inactive'
                )}
              >
                {meta.label}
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
            <span className="font-mono text-[11px] text-text-muted">Loading…</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <p className="max-w-[260px] text-center text-[12px] leading-relaxed text-text-muted">
              {totalCount === 0
                ? 'No memory entries yet. Vellum will write here as you collaborate.'
                : 'No entries match the active filters.'}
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
