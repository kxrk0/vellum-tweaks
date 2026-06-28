import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Blocks, Download, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useExtHost } from '@/stores/exthost';
import type { InstalledExtension, OpenVsxResult, ExtHostActivation } from '@shared/types';

/**
 * VS Code-style Extensions panel — one place to find and manage editor
 * extensions. Search at the top queries both Open VSX and the Microsoft VS
 * Code Marketplace; when the box is empty it shows what's installed.
 *
 * Data contributions (themes, grammars, snippets) apply directly; code-running
 * extensions (those with a `main`) activate in the extension host, so the row
 * shows their live activation status.
 */
function ExtensionsPaneInner() {
  const [installed, setInstalled] = useState<InstalledExtension[]>([]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<OpenVsxResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [installing, setInstalling] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const api = window.api;
    api.extensions.list().then(setInstalled).catch(() => {});
    return api.extensions.onChanged(setInstalled);
  }, []);

  const onSearch = useCallback((q: string) => {
    setQuery(q);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!q.trim()) { setResults([]); setSearching(false); return; }
    setSearching(true);
    debounceRef.current = setTimeout(async () => {
      try { setResults(await window.api.extensions.searchMarketplace(q)); }
      catch { setResults([]); }
      finally { setSearching(false); }
    }, 350);
  }, []);

  const install = useCallback(async (id: string) => {
    setInstalling(id);
    setError(null);
    try {
      const r = await window.api.extensions.installFromMarketplace(id);
      if (!r.ok) setError(r.error ?? 'Install failed.');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setInstalling(null);
    }
  }, []);

  const installedIds = new Set(installed.map((x) => extId(x).toLowerCase()));
  const isSearching = query.trim().length > 0;

  return (
    <div className="vlm-ext-pane" aria-label="Extensions">
      <div className="vlm-ext-pane-head">
        <span className="vlm-ext-pane-title">Extensions</span>
        <button
          type="button"
          className="vlm-ext-icon-btn"
          title="Refresh installed"
          onClick={() => window.api.extensions.list().then(setInstalled).catch(() => {})}
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="vlm-ext-search">
        <Search className="h-3.5 w-3.5 shrink-0 text-text-muted" />
        <input
          value={query}
          onChange={(e) => onSearch(e.target.value)}
          placeholder="Search extensions in Marketplace"
          spellCheck={false}
          aria-label="Search extensions"
        />
        {query && (
          <button type="button" className="vlm-ext-icon-btn" onClick={() => onSearch('')} aria-label="Clear search">
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {error && <div className="vlm-ext-error">{error}</div>}

      <div className="vlm-ext-scroll">
        {isSearching ? (
          searching && results.length === 0 ? (
            <div className="vlm-ext-empty">Searching Open VSX and Marketplace…</div>
          ) : results.length === 0 ? (
            <div className="vlm-ext-empty">No extensions match &ldquo;{query}&rdquo;.</div>
          ) : (
            results.map((r) => (
              <MarketRow
                key={r.extensionId}
                result={r}
                installed={installedIds.has(r.extensionId.toLowerCase())}
                installing={installing === r.extensionId}
                onInstall={install}
              />
            ))
          )
        ) : (
          <>
            <div className="vlm-ext-section">
              <span>Installed</span>
              <span className="vlm-ext-count">{installed.length}</span>
            </div>
            {installed.length === 0 ? (
              <div className="vlm-ext-empty">
                Nothing installed yet. Search above to add themes, snippets, language support, and code-running extensions from Open VSX or the VS Code Marketplace.
              </div>
            ) : (
              installed.map((x) => <InstalledRow key={extId(x)} ext={x} />)
            )}
          </>
        )}
      </div>
    </div>
  );
}

const MarketRow = memo(function MarketRow({
  result,
  installed,
  installing,
  onInstall,
}: {
  result: OpenVsxResult;
  installed: boolean;
  installing: boolean;
  onInstall: (id: string) => void;
}) {
  const installs = formatInstalls(result.installs);
  const source = result.source === 'vs-marketplace' ? 'Marketplace' : 'Open VSX';
  return (
    <div className="vlm-ext-row">
      {result.iconUrl ? (
        <img
          src={result.iconUrl}
          alt=""
          className="vlm-ext-row-icon"
          onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = 'hidden'; }}
        />
      ) : (
        <div className="vlm-ext-row-icon vlm-ext-row-icon--ph"><Blocks className="h-4 w-4" /></div>
      )}
      <div className="vlm-ext-row-body">
        <div className="vlm-ext-row-line1">
          <span className="vlm-ext-row-name">{result.displayName || result.extensionId}</span>
          {installs && (
            <span className="vlm-ext-row-meta"><Download className="h-2.5 w-2.5" />{installs}</span>
          )}
        </div>
        {result.description && <p className="vlm-ext-row-desc">{result.description}</p>}
        <div className="vlm-ext-row-line2">
          <span className="vlm-ext-row-pub">{result.publisher}</span>
          <span className="vlm-ext-row-badge">{source}</span>
        </div>
      </div>
      {installed ? (
        <span className="vlm-ext-row-installed">Installed</span>
      ) : (
        <button
          type="button"
          className="vlm-ext-install-btn"
          disabled={installing}
          onClick={() => onInstall(result.extensionId)}
        >
          {installing ? '…' : 'Install'}
        </button>
      )}
    </div>
  );
});

/** Stable id for an installed extension, tolerant of a missing manifest.id. */
function extId(ext: InstalledExtension): string {
  const m = ext.manifest;
  return m?.id || `${m?.publisher ?? 'unknown'}.${m?.name ?? 'extension'}`;
}

const InstalledRow = memo(function InstalledRow({ ext }: { ext: InstalledExtension }) {
  const m = ext.manifest;
  const id = extId(ext);
  const activation = useExtHost((s) =>
    s.state.activations.find((a) => a.id === id.toLowerCase())
  );
  return (
    <div className="vlm-ext-row">
      <div className="vlm-ext-row-icon vlm-ext-row-icon--ph"><Blocks className="h-4 w-4" /></div>
      <div className="vlm-ext-row-body">
        <div className="vlm-ext-row-line1">
          <span className="vlm-ext-row-name">{m.displayName || m.name}</span>
          <span className="vlm-ext-row-ver">v{m.version}</span>
        </div>
        {m.description && <p className="vlm-ext-row-desc">{m.description}</p>}
        <div className="vlm-ext-row-line2">
          <span className="vlm-ext-row-pub">{m.publisher}</span>
          {ext.kinds.map((k) => <span key={k} className="vlm-ext-row-kind">{k}</span>)}
          {ext.loadError && <span className="vlm-ext-row-kind vlm-ext-row-kind--err">error</span>}
          {ext.enabled && m.main && <ActivationBadge activation={activation} />}
        </div>
      </div>
      <div className="vlm-ext-row-actions">
        <button
          type="button"
          role="switch"
          aria-checked={ext.enabled}
          className={cn('vlm-ext-toggle', ext.enabled && 'is-on')}
          title={ext.enabled ? 'Disable' : 'Enable'}
          onClick={() => window.api.extensions.setEnabled(id, !ext.enabled)}
        >
          <span className="vlm-ext-toggle-knob" />
        </button>
        <button
          type="button"
          className="vlm-ext-icon-btn"
          title="Uninstall"
          onClick={() => window.api.extensions.uninstall(id)}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
});

function ActivationBadge({ activation }: { activation: ExtHostActivation | undefined }) {
  if (!activation) return <span className="vlm-ext-row-kind vlm-ext-act vlm-ext-act--idle">idle</span>;
  if (activation.status === 'active') {
    const ms = activation.activationMs;
    return (
      <span
        className="vlm-ext-row-kind vlm-ext-act vlm-ext-act--on"
        title={typeof ms === 'number' ? `Activated in ${ms} ms` : 'Active'}
      >
        active
      </span>
    );
  }
  if (activation.status === 'failed') {
    return (
      <span className="vlm-ext-row-kind vlm-ext-act vlm-ext-act--err" title={activation.error || 'Activation failed'}>
        failed
      </span>
    );
  }
  return <span className="vlm-ext-row-kind vlm-ext-act vlm-ext-act--pending">activating…</span>;
}

function formatInstalls(n: number | undefined): string | null {
  if (typeof n !== 'number' || n <= 0) return null;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}K`;
  return String(n);
}

export const ExtensionsPane = memo(ExtensionsPaneInner);
