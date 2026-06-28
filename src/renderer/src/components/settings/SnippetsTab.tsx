import { useEffect, useState } from 'react';
import { Pencil, Plus, Trash2, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { SnippetEntry } from '@shared/types';

// ── Helpers ───────────────────────────────────────────────────────────────────

const ALL_LANGUAGES = [
  'typescript', 'javascript', 'python', 'rust', 'go', 'java',
  'csharp', 'cpp', 'c', 'ruby', 'shell', 'html', 'css', 'scss',
  'json', 'yaml', 'markdown', 'sql', 'graphql', 'kotlin', 'swift'
];

function makeId(): string {
  // crypto.randomUUID is available in Electron's renderer (secure context).
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  }
  return String(Date.now()).slice(-12);
}

// ── Edit modal ────────────────────────────────────────────────────────────────

interface EditModalProps {
  snippet: Partial<SnippetEntry> & { id?: string };
  onSave: (entry: SnippetEntry) => Promise<void>;
  onCancel: () => void;
}

function EditModal({ snippet, onSave, onCancel }: EditModalProps): React.ReactElement {
  const isNew = !snippet.id;

  const [prefix, setPrefix] = useState(snippet.prefix ?? '');
  const [description, setDescription] = useState(snippet.description ?? '');
  const [body, setBody] = useState(snippet.body ?? '');
  const [scope, setScope] = useState<string[]>(snippet.scope ?? []);
  const [source] = useState<'user' | 'workspace'>(snippet.source ?? 'user');
  const [saving, setSaving] = useState(false);

  function toggleScope(lang: string): void {
    setScope((prev) =>
      prev.includes(lang) ? prev.filter((l) => l !== lang) : [...prev, lang]
    );
  }

  async function handleSave(): Promise<void> {
    if (!prefix.trim() || !body.trim()) return;
    setSaving(true);
    try {
      await onSave({
        id: snippet.id ?? makeId(),
        prefix: prefix.trim(),
        description: description.trim(),
        body,
        scope: scope.length > 0 ? scope : [],
        source
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="absolute inset-0 z-50 flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,0.72)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        className="vlm-surface-card relative flex flex-col gap-4 p-5"
        style={{ width: 520, maxHeight: '90vh', overflow: 'auto' }}
      >
        {/* Header */}
        <div className="flex items-center justify-between">
          <h2 className="font-display text-[13.5px] font-semibold tracking-[-0.01em] text-text-primary">
            {isNew ? 'New snippet' : 'Edit snippet'}
          </h2>
          <button
            type="button"
            onClick={onCancel}
            className="grid h-6 w-6 place-items-center rounded text-text-tertiary hover:bg-bg-elevated hover:text-text-primary"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex flex-col gap-3">
          <ModalField label="Prefix (trigger text)">
            <input
              type="text"
              value={prefix}
              onChange={(e) => setPrefix(e.target.value)}
              placeholder="e.g. cl, rnfc, useState"
              className="vlm-settings-input"
              spellCheck={false}
              autoFocus
            />
          </ModalField>

          <ModalField label="Description">
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Brief description shown in completions"
              className="vlm-settings-input"
            />
          </ModalField>

          <ModalField label="Scope (languages — empty = all)">
            <div className="flex flex-wrap gap-1.5">
              {ALL_LANGUAGES.map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => toggleScope(lang)}
                  className={cn(
                    'rounded px-2 py-0.5 font-mono text-[10px] transition-colors',
                    scope.includes(lang)
                      ? 'bg-bg-overlay text-text-primary ring-1 ring-border-strong'
                      : 'bg-bg-elevated text-text-tertiary hover:text-text-secondary'
                  )}
                >
                  {lang}
                </button>
              ))}
            </div>
          </ModalField>

          <ModalField label="Body (supports $1, ${2:placeholder} VSCode placeholders)">
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={10}
              placeholder={'console.log($1);\n$0'}
              className="vlm-settings-input resize-y font-mono text-[12px] leading-relaxed"
              spellCheck={false}
            />
          </ModalField>
        </div>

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
            onClick={() => void handleSave()}
            disabled={!prefix.trim() || !body.trim() || saving}
            className="vlm-cta h-8 px-4 text-[12px]"
          >
            {saving ? 'Saving…' : isNew ? 'Create snippet' : 'Save changes'}
          </button>
        </div>
      </div>
    </div>
  );
}

function ModalField({
  label,
  children
}: {
  label: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="vlm-mono-caps">{label}</span>
      {children}
    </div>
  );
}

// ── Snippet card ──────────────────────────────────────────────────────────────

interface SnippetCardProps {
  snippet: SnippetEntry;
  onEdit: () => void;
  onDelete: () => void;
}

function SnippetCard({ snippet, onEdit, onDelete }: SnippetCardProps): React.ReactElement {
  const [confirmDelete, setConfirmDelete] = useState(false);

  function handleDelete(): void {
    if (!confirmDelete) {
      setConfirmDelete(true);
      setTimeout(() => setConfirmDelete(false), 3000);
      return;
    }
    onDelete();
  }

  return (
    <article className="group vlm-surface-card p-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <code className="font-mono text-[13px] font-semibold text-text-primary">
              {snippet.prefix}
            </code>
            <span
              className={cn(
                'rounded px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.12em]',
                snippet.source === 'workspace'
                  ? 'bg-bg-overlay text-text-secondary'
                  : 'bg-bg-elevated text-text-muted'
              )}
            >
              {snippet.source}
            </span>
          </div>
          {snippet.description && (
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-text-secondary">
              {snippet.description}
            </p>
          )}
        </div>

        {/* Hover actions */}
        <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
          <button
            type="button"
            onClick={onEdit}
            className="grid h-6 w-6 place-items-center rounded text-text-muted hover:bg-bg-overlay hover:text-text-primary"
            title="Edit"
            aria-label={`Edit snippet: ${snippet.prefix}`}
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
            aria-label={confirmDelete ? `Confirm delete snippet: ${snippet.prefix}` : `Delete snippet: ${snippet.prefix}`}
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Scope chips */}
      {snippet.scope && snippet.scope.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {snippet.scope.map((lang) => (
            <span
              key={lang}
              className="rounded bg-bg-elevated px-1.5 py-px font-mono text-[9.5px] text-text-muted"
            >
              {lang}
            </span>
          ))}
        </div>
      )}

      {/* Body preview */}
      <pre className="mt-2 max-h-[60px] overflow-hidden rounded bg-bg-elevated p-2 font-mono text-[11px] leading-relaxed text-text-tertiary">
        {snippet.body.split('\n').slice(0, 3).join('\n')}
        {snippet.body.split('\n').length > 3 && '\n…'}
      </pre>
    </article>
  );
}

// ── Tab root ──────────────────────────────────────────────────────────────────

export function SnippetsTab(): React.ReactElement {
  const [snippets, setSnippets] = useState<SnippetEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Partial<SnippetEntry> | null>(null);

  async function reload(): Promise<void> {
    try {
      setSnippets(await window.api.snippets.list());
    } catch {
      // IPC unavailable — degrade to empty list.
    }
  }

  useEffect(() => {
    void reload().finally(() => setLoading(false));
    return window.api.snippets.onChanged(setSnippets);
  }, []);

  async function handleSave(entry: SnippetEntry): Promise<void> {
    await window.api.snippets.save(entry);
    setEditing(null);
  }

  async function handleDelete(id: string): Promise<void> {
    await window.api.snippets.delete(id);
    setSnippets((prev) => prev.filter((s) => s.id !== id));
  }

  return (
    <div className="relative h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[640px] px-5 py-5">
        {/* Header */}
        <div className="mb-6 flex items-start justify-between">
          <div>
            <h2 className="text-[22px] font-medium tracking-[-0.02em] text-text-primary">Snippets</h2>
            <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
              VSCode-compatible code snippets with <code className="font-mono text-[12px]">$1</code>/<code className="font-mono text-[12px]">{'${2:name}'}</code> placeholder support.
              User snippets apply globally; workspace snippets live in{' '}
              <code className="font-mono text-[12px] text-text-secondary">.vellum/snippets/</code>.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setEditing({ source: 'user' })}
            className="vlm-cta ml-4 h-8 shrink-0 gap-1 px-3 text-[12px]"
          >
            <Plus className="h-3.5 w-3.5" />
            New
          </button>
        </div>

        {/* List */}
        {loading ? (
          <div className="py-8 text-center font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">
            Loading…
          </div>
        ) : snippets.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border-faint py-10 text-center">
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">
              No snippets yet
            </p>
            <button
              type="button"
              onClick={() => setEditing({ source: 'user' })}
              className="mt-3 text-[12px] text-text-tertiary underline-offset-2 hover:text-text-secondary hover:underline"
            >
              Create your first snippet
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {snippets.map((s) => (
              <SnippetCard
                key={s.id}
                snippet={s}
                onEdit={() => setEditing(s)}
                onDelete={() => void handleDelete(s.id)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Edit modal */}
      {editing !== null && (
        <EditModal
          snippet={editing}
          onSave={handleSave}
          onCancel={() => setEditing(null)}
        />
      )}
    </div>
  );
}
