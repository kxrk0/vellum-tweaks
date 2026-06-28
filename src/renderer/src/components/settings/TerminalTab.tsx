import { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, Trash2, X, Check } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { TerminalProfile } from '@shared/types';

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline gap-3">
      <h2 className="vlm-mono-caps !text-text-tertiary">{children}</h2>
      <div className="h-px flex-1 bg-border-faint" />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Profile edit modal                                                   */
/* ------------------------------------------------------------------ */

interface ProfileModalProps {
  profile: TerminalProfile | null; // null = new
  onSave: (p: TerminalProfile) => void;
  onClose: () => void;
}

function ProfileModal({ profile, onSave, onClose }: ProfileModalProps) {
  const [name, setName] = useState(profile?.name ?? '');
  const [shell, setShell] = useState(profile?.shell ?? '');
  const [argsText, setArgsText] = useState((profile?.args ?? []).join('\n'));
  const [envText, setEnvText] = useState(
    Object.entries(profile?.env ?? {})
      .map(([k, v]) => `${k}=${v}`)
      .join('\n')
  );
  const [cwd, setCwd] = useState(profile?.cwd ?? '');

  const isValid = name.trim() !== '' && shell.trim() !== '';

  const handleSave = useCallback(() => {
    if (!isValid) return;

    const args = argsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    const env: Record<string, string> = {};
    for (const line of envText.split('\n')) {
      const eq = line.indexOf('=');
      if (eq > 0) {
        env[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
      }
    }

    onSave({
      id: profile?.id ?? crypto.randomUUID(),
      name: name.trim(),
      shell: shell.trim(),
      args: args.length > 0 ? args : undefined,
      env: Object.keys(env).length > 0 ? env : undefined,
      cwd: cwd.trim() || undefined,
      builtin: false
    });
  }, [isValid, name, shell, argsText, envText, cwd, profile, onSave]);

  // Escape to close
  useEffect(() => {
    const h = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="vlm-surface-card w-full max-w-[480px] overflow-hidden rounded-xl shadow-2xl">
        {/* Header */}
        <div className="flex h-11 items-center justify-between border-b border-border-faint px-4">
          <span className="font-display text-[13px] font-semibold tracking-[-0.01em] text-text-primary">
            {profile ? 'Edit Profile' : 'New Profile'}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="grid h-7 w-7 place-items-center rounded text-text-tertiary hover:bg-bg-elevated hover:text-text-primary"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex flex-col gap-3.5 p-4">
          <div>
            <label className="vlm-mono-caps mb-1.5 block">Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. zsh, PowerShell 7"
              className="h-8 w-full rounded-md border border-border bg-bg-elevated px-3 text-[12.5px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
            />
          </div>

          <div>
            <label className="vlm-mono-caps mb-1.5 block">Shell executable</label>
            <input
              type="text"
              value={shell}
              onChange={(e) => setShell(e.target.value)}
              placeholder="e.g. /bin/zsh or powershell.exe"
              className="h-8 w-full rounded-md border border-border bg-bg-elevated px-3 font-mono text-[12px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
            />
          </div>

          <div>
            <label className="vlm-mono-caps mb-1.5 block">Args (one per line)</label>
            <textarea
              value={argsText}
              onChange={(e) => setArgsText(e.target.value)}
              placeholder="--login&#10;-i"
              rows={3}
              className="w-full resize-none rounded-md border border-border bg-bg-elevated px-3 py-2 font-mono text-[12px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
            />
          </div>

          <div>
            <label className="vlm-mono-caps mb-1.5 block">Env (KEY=VALUE per line)</label>
            <textarea
              value={envText}
              onChange={(e) => setEnvText(e.target.value)}
              placeholder="MY_VAR=hello"
              rows={3}
              className="w-full resize-none rounded-md border border-border bg-bg-elevated px-3 py-2 font-mono text-[12px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
            />
          </div>

          <div>
            <label className="vlm-mono-caps mb-1.5 block">Working directory (optional)</label>
            <input
              type="text"
              value={cwd}
              onChange={(e) => setCwd(e.target.value)}
              placeholder="/home/user or C:\Projects"
              className="h-8 w-full rounded-md border border-border bg-bg-elevated px-3 font-mono text-[12px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-border-faint px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-md px-3 text-[12px] text-text-tertiary hover:bg-bg-elevated hover:text-text-primary"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={!isValid}
            className="vlm-cta h-8 px-4 text-[12px] disabled:opacity-40"
          >
            <Check className="h-3.5 w-3.5" />
            {profile ? 'Save changes' : 'Create'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Profile row                                                          */
/* ------------------------------------------------------------------ */

interface ProfileRowProps {
  profile: TerminalProfile;
  onEdit: () => void;
  onDelete: () => void;
}

function ProfileRow({ profile, onEdit, onDelete }: ProfileRowProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);

  const handleDelete = useCallback((): void => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      setTimeout(() => setConfirmDelete(false), 3000);
      return;
    }
    onDelete();
  }, [confirmDelete, onDelete]);

  return (
    <div className="flex items-center gap-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-medium text-text-primary">{profile.name}</span>
          {profile.builtin && (
            <span className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-text-muted">
              built-in
            </span>
          )}
        </div>
        <div className="mt-0.5 truncate font-mono text-[11px] text-text-muted">
          {profile.shell}
          {profile.args && profile.args.length > 0 ? ' ' + profile.args.join(' ') : ''}
        </div>
      </div>

      {!profile.builtin && (
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onEdit}
            className="grid h-7 w-7 place-items-center rounded text-text-tertiary hover:bg-bg-elevated hover:text-text-primary"
            aria-label={`Edit ${profile.name}`}
          >
            <Pencil className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={handleDelete}
            className={cn(
              'grid h-7 w-7 place-items-center rounded text-text-tertiary transition-colors',
              confirmDelete
                ? 'bg-[rgba(238,0,0,0.12)] text-danger'
                : 'hover:bg-bg-elevated hover:text-danger'
            )}
            aria-label={confirmDelete ? 'Click again to confirm delete' : `Delete ${profile.name}`}
            title={confirmDelete ? 'Click again to confirm' : undefined}
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* TerminalTab                                                          */
/* ------------------------------------------------------------------ */

export function TerminalTab() {
  const [profiles, setProfiles] = useState<TerminalProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingProfile, setEditingProfile] = useState<TerminalProfile | null | undefined>(
    undefined // undefined = modal closed, null = new profile
  );

  const loadProfiles = useCallback(async () => {
    try {
      const result = await window.api.terminal.listProfiles();
      setProfiles(result);
    } catch {
      // terminal IPC not yet wired up in this render context
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProfiles();
  }, [loadProfiles]);

  const handleSave = useCallback(
    async (profile: TerminalProfile) => {
      try {
        await window.api.terminal.saveProfile(profile);
        await loadProfiles();
      } catch { /* ignore */ }
      setEditingProfile(undefined);
    },
    [loadProfiles]
  );

  const handleDelete = useCallback(
    async (id: string) => {
      try {
        await window.api.terminal.deleteProfile(id);
        await loadProfiles();
      } catch { /* ignore */ }
    },
    [loadProfiles]
  );

  const builtins = profiles.filter((p) => p.builtin);
  const userProfiles = profiles.filter((p) => !p.builtin);

  return (
    <>
      <div className="h-full overflow-y-auto">
        <div className="mx-auto w-full max-w-[640px] px-5 py-5">
          <div className="mb-6">
            <h2 className="text-[22px] font-medium tracking-[-0.02em] text-text-primary">Terminal</h2>
            <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
              Shell profiles for the integrated terminal. Built-in profiles are auto-detected; custom profiles let you configure additional shells or environments.
            </p>
          </div>
          <SectionHeading>Built-in Profiles</SectionHeading>
          <div className="vlm-surface-card divide-y divide-border-faint px-3">
            {loading ? (
              <div className="py-4 text-center text-[12px] text-text-muted">Detecting…</div>
            ) : builtins.length === 0 ? (
              <div className="py-4 text-center text-[12px] text-text-muted">
                No built-in shells detected.
              </div>
            ) : (
              builtins.map((p) => (
                <ProfileRow
                  key={p.id}
                  profile={p}
                  onEdit={() => setEditingProfile(p)}
                  onDelete={() => void handleDelete(p.id)}
                />
              ))
            )}
          </div>

          <div className="mt-6">
            <SectionHeading>Custom Profiles</SectionHeading>
            <div className="vlm-surface-card divide-y divide-border-faint px-3">
              {userProfiles.length === 0 ? (
                <div className="py-4 text-center text-[12px] text-text-muted">
                  No custom profiles yet.
                </div>
              ) : (
                userProfiles.map((p) => (
                  <ProfileRow
                    key={p.id}
                    profile={p}
                    onEdit={() => setEditingProfile(p)}
                    onDelete={() => void handleDelete(p.id)}
                  />
                ))
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setEditingProfile(null)}
            className="mt-4 inline-flex h-8 items-center gap-2 rounded-md border border-border-faint px-3 text-[12px] text-text-tertiary hover:border-border hover:text-text-primary"
          >
            <Plus className="h-3.5 w-3.5" />
            New profile
          </button>
        </div>
      </div>

      {editingProfile !== undefined && (
        <ProfileModal
          profile={editingProfile}
          onSave={(p) => void handleSave(p)}
          onClose={() => setEditingProfile(undefined)}
        />
      )}
    </>
  );
}
