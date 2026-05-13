import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Package2, Search, Trash2, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { InstalledExtension, OpenVsxResult, VsixContributionKind } from '@shared/types';

// ── Helpers ───────────────────────────────────────────────────────────────────

function kindBadge(kind: VsixContributionKind) {
  const labels: Record<VsixContributionKind, string> = {
    themes: 'theme',
    grammars: 'grammar',
    snippets: 'snippets',
  };
  return labels[kind];
}

// ── Sub-components ────────────────────────────────────────────────────────────

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <div className="vlm-extensions-heading mb-3 flex items-baseline gap-3">
      <h2 className="vlm-mono-caps !text-text-tertiary">{children}</h2>
      <div className="h-px flex-1 bg-border-faint" />
    </div>
  );
}

function KindBadge({ kind }: { kind: VsixContributionKind }) {
  return (
    <span
      className="vlm-extensions-badge inline-flex items-center rounded px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-[0.1em]"
      style={{
        background: 'rgba(255,255,255,0.05)',
        color: 'rgba(255,255,255,0.45)',
        border: '1px solid rgba(255,255,255,0.08)',
      }}
    >
      {kindBadge(kind)}
    </span>
  );
}

function VersionPill({ version }: { version: string }) {
  return (
    <span
      className="vlm-extensions-version rounded-full px-2 py-0.5 font-mono text-[9px] tracking-wide"
      style={{
        background: 'rgba(255,255,255,0.06)',
        color: 'rgba(255,255,255,0.38)',
        border: '1px solid rgba(255,255,255,0.07)',
      }}
    >
      v{version}
    </span>
  );
}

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

function ExtensionCard({
  ext,
  onToggle,
  onUninstall,
}: {
  ext: InstalledExtension;
  onToggle: (id: string, enabled: boolean) => void;
  onUninstall: (id: string) => void;
}) {
  const [confirmUninstall, setConfirmUninstall] = useState(false);
  const { manifest, enabled, loadError, kinds } = ext;
  const id = `${manifest.publisher}.${manifest.name}`.toLowerCase();
  const displayName = manifest.displayName ?? manifest.name;

  return (
    <div
      className={cn(
        'vlm-extensions-card rounded-lg border border-border-faint bg-bg-elevated p-4 transition-opacity',
        !enabled && 'opacity-50'
      )}
    >
      {/* Header */}
      <div className="flex items-start gap-3">
        <div
          className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border-faint bg-bg-surface"
          aria-hidden
        >
          <Package2 className="h-4 w-4 text-text-muted" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-display text-[14px] font-medium leading-none text-text-primary">
              {displayName}
            </span>
            <VersionPill version={manifest.version} />
            <span className="font-mono text-[10px] text-text-muted">
              {manifest.publisher}
            </span>
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-text-tertiary">{id}</div>
        </div>
        {!loadError && (
          <Toggle checked={enabled} onChange={(v) => onToggle(id, v)} />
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
        <p className="mt-2 text-[11px] leading-snug text-danger/80" style={{ marginLeft: '44px' }}>
          Error: {loadError}
        </p>
      )}

      {/* Footer: kind badges + uninstall */}
      <div className="mt-3 flex items-center gap-2" style={{ marginLeft: '44px' }}>
        {kinds.map((k) => (
          <KindBadge key={k} kind={k} />
        ))}
        <div className="flex-1" />
        {confirmUninstall ? (
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-text-tertiary">Remove extension?</span>
            <button
              type="button"
              onClick={() => { onUninstall(id); setConfirmUninstall(false); }}
              className="text-[11px] text-danger hover:text-danger/80"
            >
              Remove
            </button>
            <button
              type="button"
              onClick={() => setConfirmUninstall(false)}
              className="text-[11px] text-text-muted hover:text-text-secondary"
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmUninstall(true)}
            className="flex items-center gap-1 text-[11px] text-text-muted transition-colors hover:text-danger"
            aria-label={`Uninstall ${displayName}`}
          >
            <Trash2 className="h-3 w-3" />
            Uninstall
          </button>
        )}
      </div>
    </div>
  );
}

function MarketplaceRow({
  result,
  onInstall,
  installing,
}: {
  result: OpenVsxResult;
  onInstall: (id: string) => void;
  installing: boolean;
}) {
  return (
    <div className="vlm-extensions-mkt-row flex items-center gap-3 rounded-lg border border-border-faint bg-bg-elevated px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-display text-[13px] font-medium text-text-primary">
            {result.displayName || result.extensionId}
          </span>
          <span
            className="rounded-full px-2 py-0.5 font-mono text-[9px] tracking-wide"
            style={{
              background: 'rgba(255,255,255,0.05)',
              color: 'rgba(255,255,255,0.38)',
              border: '1px solid rgba(255,255,255,0.07)',
            }}
          >
            v{result.version}
          </span>
          <span className="font-mono text-[10px] text-text-muted">{result.publisher}</span>
        </div>
        {result.description && (
          <p className="mt-0.5 line-clamp-1 text-[11px] text-text-tertiary">{result.description}</p>
        )}
      </div>
      <button
        type="button"
        onClick={() => onInstall(result.extensionId)}
        disabled={installing}
        className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-border-faint px-3 text-[11.5px] text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary disabled:opacity-40"
      >
        <Download className="h-3.5 w-3.5" />
        {installing ? 'Installing…' : 'Install'}
      </button>
    </div>
  );
}

// ── Drop zone ─────────────────────────────────────────────────────────────────

function DropZone({ onFile }: { onFile: (file: File) => void }) {
  const [dragging, setDragging] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) onFile(file);
  };

  return (
    <div
      ref={ref}
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      className={cn(
        'vlm-extensions-dropzone flex flex-col items-center justify-center rounded-lg border-2 border-dashed py-8 text-center transition-colors',
        dragging
          ? 'border-border-strong bg-bg-elevated/50'
          : 'border-border-faint hover:border-border-default'
      )}
    >
      <Package2 className="mb-2 h-8 w-8 text-text-muted opacity-40" />
      <p className="text-[12px] text-text-muted">
        Drop a <span className="font-mono text-text-secondary">.vsix</span> file here to install
      </p>
      <p className="mt-1 text-[11px] text-text-tertiary">Themes, grammars, and snippets only</p>
    </div>
  );
}

// ── Main tab ──────────────────────────────────────────────────────────────────

export function ExtensionsTab() {
  const [extensions, setExtensions] = useState<InstalledExtension[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<OpenVsxResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [installing, setInstalling] = useState<string | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);
  const searchRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Load initial list and subscribe to changes.
  useEffect(() => {
    const api = window.api;
    api.extensions.list().then(setExtensions).catch(() => {});
    const unsub = api.extensions.onChanged(setExtensions);
    return unsub;
  }, []);

  // Debounced marketplace search.
  const handleSearchChange = useCallback((q: string) => {
    setSearchQuery(q);
    if (searchRef.current) clearTimeout(searchRef.current);
    if (!q.trim()) { setSearchResults([]); return; }
    searchRef.current = setTimeout(async () => {
      setSearching(true);
      try {
        const results = await window.api.extensions.searchMarketplace(q);
        setSearchResults(results);
      } catch { /* network unavailable */ } finally {
        setSearching(false);
      }
    }, 400);
  }, []);

  const handleToggle = (id: string, enabled: boolean): void => {
    void window.api.extensions.setEnabled(id, enabled);
  };

  const handleUninstall = (id: string): void => {
    void window.api.extensions.uninstall(id);
  };

  const handleMarketplaceInstall = async (extensionId: string): Promise<void> => {
    setInstalling(extensionId);
    setInstallError(null);
    try {
      const result = await window.api.extensions.installFromMarketplace(extensionId);
      if (!result.ok) setInstallError(result.error ?? 'Install failed.');
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : 'Install failed.');
    } finally {
      setInstalling(null);
    }
  };

  const handleDropFile = async (file: File): Promise<void> => {
    setInstallError(null);
    const buf = await file.arrayBuffer();
    const result = await window.api.extensions.install({ zipData: buf });
    if (!result.ok) setInstallError(result.error ?? 'Install failed.');
  };

  const handlePickFile = (): void => {
    setInstallError(null);
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.vsix,.zip';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      const buf = await file.arrayBuffer();
      const result = await window.api.extensions.install({ zipData: buf });
      if (!result.ok) setInstallError(result.error ?? 'Install failed.');
    };
    input.click();
  };

  return (
    <div className="vlm-extensions-tab h-full overflow-y-auto">
      <div className="w-full max-w-[640px]">
        {/* Header */}
        <div className="mb-5">
          <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-text-primary">
            Extensions
          </h2>
          <p className="mt-1 text-[12px] leading-relaxed text-text-tertiary">
            Install VSCode-compatible themes, TextMate grammars, and snippet libraries
            directly from <span className="font-mono text-text-secondary">.vsix</span> files
            or the Open VSX Registry. Extensions with activation events or commands are
            not supported — data-only contributions only.
          </p>
        </div>

        {/* Install from file */}
        <div className="mb-5">
          <DropZone onFile={handleDropFile} />
          <button
            type="button"
            onClick={handlePickFile}
            className="mt-2 inline-flex h-7 items-center gap-1.5 rounded-md border border-border-faint px-3 text-[11.5px] text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary"
          >
            <Package2 className="h-3.5 w-3.5" />
            Browse .vsix file…
          </button>
        </div>

        {/* Install error */}
        {installError && (
          <div className="mb-4 flex items-start gap-2 rounded-md border border-danger/20 bg-danger/5 px-3 py-2 text-[12px] text-danger/80">
            <span className="flex-1">{installError}</span>
            <button
              type="button"
              onClick={() => setInstallError(null)}
              className="shrink-0 opacity-60 hover:opacity-100"
              aria-label="Dismiss"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Open VSX search */}
        <div className="mb-5">
          <SectionHeading>Open VSX Registry</SectionHeading>
          <div className="relative mb-3">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="Search themes, grammars, snippets…"
              className="h-8 w-full rounded-md border border-border-faint bg-bg-elevated pl-8 pr-3 text-[12px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
            />
          </div>
          {searching && (
            <p className="text-[11px] text-text-muted">Searching Open VSX…</p>
          )}
          {!searching && searchResults.length > 0 && (
            <div className="flex flex-col gap-2">
              {searchResults.map((r) => (
                <MarketplaceRow
                  key={r.extensionId}
                  result={r}
                  onInstall={handleMarketplaceInstall}
                  installing={installing === r.extensionId}
                />
              ))}
            </div>
          )}
          {!searching && searchQuery && searchResults.length === 0 && (
            <p className="text-[11px] text-text-muted">
              No results found. Try a different search term.
            </p>
          )}
        </div>

        {/* Installed */}
        <SectionHeading>Installed</SectionHeading>
        {extensions.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-10 text-center">
            <Package2 className="h-8 w-8 text-text-muted opacity-30" />
            <p className="text-[12px] text-text-muted">
              No extensions installed. Install from a .vsix file or the Open VSX Registry above.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {extensions.map((ext) => {
              const id = `${ext.manifest.publisher}.${ext.manifest.name}`.toLowerCase();
              return (
                <ExtensionCard
                  key={id}
                  ext={ext}
                  onToggle={handleToggle}
                  onUninstall={handleUninstall}
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
