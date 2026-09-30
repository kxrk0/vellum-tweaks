import { useEffect, useState } from 'react';
import { FolderOpen, Puzzle, Trash2 } from 'lucide-react';
import { cn } from '@/lib/cn';
import { confirm } from '@/components/ConfirmDialog';
import type { InstalledPlugin, PluginPermission } from '@shared/types';
import { t } from '@/i18n';
import { useOrgLock } from '@/hooks/useOrgLock';

// ── Helpers ──────────────────────────────────────────────────────────────────

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline gap-3">
      <h2 className="vlm-mono-caps !text-text-tertiary">{children}</h2>
      <div className="h-px flex-1 bg-border-faint" />
    </div>
  );
}

function PermissionBadge({ perm }: { perm: PluginPermission }) {
  const label = perm.kind;
  return (
    <span
      className="inline-flex items-center rounded px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-[0.1em]"
      style={{
        background: 'rgba(255,255,255,0.05)',
        color: 'rgba(255,255,255,0.45)',
        border: '1px solid rgba(255,255,255,0.08)'
      }}
    >
      {label}
    </span>
  );
}

function VersionPill({ version }: { version: string }) {
  return (
    <span
      className="rounded-full px-2 py-0.5 font-mono text-[9px] tracking-wide"
      style={{
        background: 'rgba(255,255,255,0.06)',
        color: 'rgba(255,255,255,0.38)',
        border: '1px solid rgba(255,255,255,0.07)'
      }}
    >
      v{version}
    </span>
  );
}

// ── Toggle ────────────────────────────────────────────────────────────────────

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="vlm-toggle"
      data-checked={checked ? 'true' : 'false'}
    >
      <span className="vlm-toggle-thumb" data-checked={checked ? 'true' : 'false'} />
    </button>
  );
}

// ── Plugin card ───────────────────────────────────────────────────────────────

function PluginCard({ plugin, onToggle, onUninstall }: {
  plugin: InstalledPlugin;
  onToggle: (id: string, enabled: boolean) => void;
  onUninstall: (id: string) => void;
}) {
  const { manifest, enabled, loadError } = plugin;

  const handleUninstallClick = async (): Promise<void> => {
    const ok = await confirm({
      title: t('plugtab.uninstallConfirmTitle', { name: manifest.name }),
      body: manifest.permissions?.length ? t('plugtab.uninstallConfirmBodyPerms', { count: manifest.permissions.length }) : t('plugtab.uninstallConfirmBody'),
      confirmLabel: t('exttab.uninstall'),
      danger: true,
    });
    if (ok) onUninstall(manifest.id);
  };

  return (
    <div
      className={cn(
        'rounded-lg border border-border-faint bg-bg-elevated p-4 transition-opacity',
        !enabled && 'opacity-50'
      )}
    >
      {/* Header row */}
      <div className="flex items-start gap-3">
        {/* Icon */}
        <div
          className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border-faint bg-bg-surface"
          aria-hidden
        >
          <Puzzle className="h-4 w-4 text-text-muted" />
        </div>

        {/* Name + meta */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-display text-[14px] font-medium leading-none text-text-primary">
              {manifest.name}
            </span>
            <VersionPill version={manifest.version} />
            {manifest.author && (
              <span className="font-mono text-[10px] text-text-muted">
                by {manifest.author}
              </span>
            )}
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-text-tertiary">
            {manifest.id}
          </div>
        </div>

        {/* Toggle */}
        {!loadError && (
          <Toggle
            checked={enabled}
            onChange={(v) => onToggle(manifest.id, v)}
          />
        )}
      </div>

      {/* Description */}
      {manifest.description && (
        <p
          className="mt-2.5 line-clamp-2 text-[12px] leading-relaxed text-text-secondary"
          style={{ marginLeft: '44px' }}
        >
          {manifest.description}
        </p>
      )}

      {/* Load error */}
      {loadError && (
        <p
          className="mt-2 text-[11px] leading-snug text-danger/80"
          style={{ marginLeft: '44px' }}
        >
          Error: {loadError}
        </p>
      )}

      {/* Footer: permissions + uninstall */}
      <div
        className="mt-3 flex items-center gap-2"
        style={{ marginLeft: '44px' }}
      >
        {/* Permission badges */}
        {(manifest.permissions ?? []).map((p, i) => (
          <PermissionBadge key={i} perm={p} />
        ))}
        <div className="flex-1" />

        {/* Uninstall */}
        <button
          type="button"
          onClick={() => void handleUninstallClick()}
          className="flex items-center gap-1 text-[11px] text-text-muted transition-colors hover:text-danger"
          aria-label={t('exttab.uninstall')}
        >
          <Trash2 className="h-3 w-3" />
          {t('exttab.uninstall')}
        </button>
      </div>
    </div>
  );
}

// ── Main section ──────────────────────────────────────────────────────────────

export function PluginManagerSection() {
  const [plugins, setPlugins] = useState<InstalledPlugin[]>([]);
  const [pluginsDir, setPluginsDir] = useState<string>('');
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  const [urlInput, setUrlInput] = useState('');
  // An org policy can forbid installing. Main refuses the channel either
  // way — the renderer is one caller of it — so this is only what stops a
  // button moving and coming back with nothing said.
  const installLock = useOrgLock('pluginInstall');

  useEffect(() => {
    const api = window.api;

    // Load initial list.
    api.plugins.list().then((list) => {
      setPlugins(list);
      if (list.length > 0 && list[0]) {
        const parts = list[0].rootDir.split(/[\\/]/);
        parts.pop(); // remove plugin id segment
        setPluginsDir(parts.join('/'));
      }
    }).catch(() => {});

    // Subscribe to changes.
    const unsub = api.plugins.onChanged((list) => {
      setPlugins(list);
    });

    return unsub;
  }, []);

  const handleToggle = (id: string, enabled: boolean): void => {
    void window.api.plugins.setEnabled(id, enabled);
  };

  const handleUninstall = (id: string): void => {
    void window.api.plugins.uninstall(id);
  };

  const handleOpenFolder = (): void => {
    void window.api.plugins.openFolder().then((ok) => {
      if (!ok && pluginsDir) {
        navigator.clipboard.writeText(pluginsDir).catch(() => {});
      }
    }).catch(() => {
      if (pluginsDir) navigator.clipboard.writeText(pluginsDir).catch(() => {});
    });
  };

  const handleInstallFromFolder = (): void => {
    setInstallError(null);
    // Electron doesn't expose a folder-picker via contextBridge by default;
    // we trigger a native dialog via the existing workspace.openFolder pattern
    // by creating an invisible input.
    const input = document.createElement('input');
    input.type = 'file';
    // webkitdirectory is non-standard but supported in Chromium / Electron.
    (input as HTMLInputElement & { webkitdirectory: boolean }).webkitdirectory = true;
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      // Extract folder path from the file's path (Electron exposes full paths).
      const filePath: string = (file as File & { path?: string }).path ?? '';
      if (!filePath) return;
      const folderPath = filePath.replace(/[\\/][^\\/]+$/, '');
      setInstalling(true);
      try {
        await window.api.plugins.install({ folderPath: folderPath || undefined });
      } catch (err) {
        setInstallError(err instanceof Error ? err.message : t('plugins.installFailed'));
      } finally {
        setInstalling(false);
      }
    };
    input.click();
  };

  const handleInstallFromUrl = async (): Promise<void> => {
    const url = urlInput.trim();
    if (!url) return;
    if (!/^https:\/\//i.test(url)) {
      setInstallError(t('plugtab.httpsOnly'));
      return;
    }
    setInstallError(null);
    setInstalling(true);
    try {
      // Renderer-side fetch — works for hosts the CSP / egress gate allow.
      // Plugin .zip files are typically hosted on GitHub, a plugin registry,
      // or a self-hosted server the user has whitelisted.
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      const zipData = await res.arrayBuffer();
      if (zipData.byteLength < 64) {
        throw new Error('Downloaded file is too small to be a valid plugin.');
      }
      const result = await window.api.plugins.install({ zipData });
      if (!result.ok) {
        throw new Error(result.error ?? 'Install failed');
      }
      setUrlInput('');
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : String(err));
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div className="w-full">
      <div className="w-full">
        {/* Header */}
        <div className="mb-5">
          <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-text-primary">
            {t('plugtab.title')}
          </h2>
          <p className="mt-1 text-[12px] leading-relaxed text-text-tertiary">
            {t('plugtab.desc')}
          </p>
        </div>

        {/* An org policy can forbid installing. Main refuses the channel
            either way; this is what stops a button moving and coming back
            with no explanation — useOrgLock's own reason for existing. */}
        {installLock && (
          <div className="vlm-settings-row-desc mb-3 text-[var(--warning)]">
            {installLock.reason}
            {installLock.contact ? ` — ${installLock.contact}` : ''}
          </div>
        )}
        {/* Toolbar */}
        <div className="mb-5 flex items-center gap-2">
          <button
            type="button"
            onClick={handleOpenFolder}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border-faint px-3 text-[11.5px] text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary"
            title={pluginsDir || t('plugtab.openFolder')}
          >
            <FolderOpen className="h-3.5 w-3.5" />
            {t('plugtab.openFolder')}
          </button>
          <button
            type="button"
            onClick={handleInstallFromFolder}
            disabled={installing || !!installLock}
            title={installLock?.reason}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border-faint px-3 text-[11.5px] text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary disabled:opacity-40"
          >
            {installing ? t('exttab.installing') : t('plugtab.installFolder')}
          </button>
        </div>

        {/* Install from URL */}
        <div className="mb-5 flex items-center gap-2">
          <input
            type="url"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void handleInstallFromUrl(); }}
            placeholder={t('plugtab.urlPlaceholder')}
            disabled={installing || !!installLock}
            title={installLock?.reason}
            className="vlm-focus-ring h-7 flex-1 rounded-md border border-border-faint bg-bg-elevated px-3 font-mono text-[11.5px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-default disabled:opacity-40"
          />
          <button
            type="button"
            onClick={() => void handleInstallFromUrl()}
            disabled={installing || !urlInput.trim() || !!installLock}
            title={installLock?.reason}
            className="vlm-focus-ring vlm-press inline-flex h-7 items-center gap-1.5 rounded-md border border-border-faint px-3 text-[11.5px] text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary disabled:opacity-40"
          >
            {installing ? t('exttab.installing') : t('plugtab.installUrl')}
          </button>
        </div>

        {/* Install error */}
        {installError && (
          <div className="mb-4 rounded-md border border-danger/20 bg-danger/5 px-3 py-2 text-[12px] text-danger/80">
            {installError}
          </div>
        )}

        {/* Plugin list */}
        <SectionHeading>{t('exttab.installed')}</SectionHeading>

        {plugins.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-10 text-center">
            <Puzzle className="h-8 w-8 text-text-muted opacity-30" />
            <p className="text-[12px] text-text-muted">
              {t('plugtab.none')}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {plugins.map((p) => (
              <PluginCard
                key={p.manifest.id}
                plugin={p}
                onToggle={handleToggle}
                onUninstall={handleUninstall}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
