import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCw, ExternalLink, ChevronDown, Camera, Globe, FileCode2, Link2 } from 'lucide-react';
import { usePreview, type PreviewSource } from '@/stores/preview';
import { useT } from '@/i18n';

/**
 * PreviewPanel — the rail's Preview tab. Renders the active preview source
 * (a dev server, an HTML file the agent wrote, or a typed URL) in a live
 * Electron <webview>. The guest is hardened by will-attach-webview in main
 * (no preload/node, sandboxed) and lives in its own `preview` partition so
 * the app's CSP + egress policy don't leak into the previewed page.
 *
 * <webview> is a custom element with no React typings, so it's created via
 * createElement and driven imperatively for reload — the src attribute alone
 * handles source switching (Electron navigates on attribute change).
 */

interface WebviewTag extends HTMLElement {
  reload(): void;
  getURL(): string;
  capturePage(): Promise<{ toDataURL(): string }>;
}

function iconFor(kind: PreviewSource['kind']): typeof Globe {
  if (kind === 'dev') return Globe;
  if (kind === 'file') return FileCode2;
  return Link2;
}

export function PreviewPanel() {
  const tt = useT();
  const sources = usePreview((s) => s.sources);
  const activeId = usePreview((s) => s.activeId);
  const reloadNonce = usePreview((s) => s.reloadNonce);
  const setActive = usePreview((s) => s.setActive);
  const addManual = usePreview((s) => s.addManual);
  const requestReload = usePreview((s) => s.requestReload);

  const active = useMemo(() => sources.find((s) => s.id === activeId) ?? null, [sources, activeId]);

  const webviewRef = useRef<WebviewTag | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [manualUrl, setManualUrl] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);

  // Loading / failure lifecycle. Bound once; the listeners read fresh state
  // through their own event payloads so no stale-closure hazard.
  const attach = useCallback((el: WebviewTag | null) => {
    webviewRef.current = el;
    if (!el) return;
    el.addEventListener('did-start-loading', () => { setLoading(true); setFailed(null); });
    el.addEventListener('did-stop-loading', () => setLoading(false));
    el.addEventListener('did-fail-load', (e: Event) => {
      // -3 is ERR_ABORTED — fired on every normal navigation/redirect; benign.
      const code = (e as unknown as { errorCode?: number }).errorCode;
      if (code === -3) return;
      setLoading(false);
      setFailed(String((e as unknown as { errorDescription?: string }).errorDescription ?? 'load failed'));
    });
  }, []);

  // Imperative reload when the refresh button bumps the nonce (src is
  // unchanged, so React won't re-navigate on its own).
  useEffect(() => {
    if (reloadNonce > 0) webviewRef.current?.reload();
  }, [reloadNonce]);

  // Close the source menu on any outside click.
  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent): void => {
      if (!wrapRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [menuOpen]);

  const submitManual = useCallback(() => {
    const raw = manualUrl.trim();
    if (!raw) return;
    const url = /^[a-z]+:\/\//i.test(raw) ? raw : `http://${raw}`;
    addManual(url);
    setManualUrl('');
    setMenuOpen(false);
  }, [manualUrl, addManual]);

  const openExternal = useCallback(() => {
    // The main window's setWindowOpenHandler routes http/https to the OS
    // browser (shell.openExternal) and denies the in-app open.
    if (active) window.open(active.url, '_blank');
  }, [active]);

  // Snapshot the live preview and hand it to the composer as an attachment —
  // the user closes the seeing-agent loop ("make this bigger" with the screen
  // in hand). ChatInput listens for vlm:preview-capture.
  const capture = useCallback(async () => {
    const wv = webviewRef.current;
    if (!wv) return;
    try {
      const img = await wv.capturePage();
      window.dispatchEvent(
        new CustomEvent('vlm:preview-capture', { detail: { dataUrl: img.toDataURL() } })
      );
    } catch {
      /* capturePage only works once the guest has painted — ignore early clicks */
    }
  }, []);

  if (!active) {
    return (
      <div className="vlm-preview-empty">
        <Globe size={22} strokeWidth={1.5} className="opacity-40" />
        <p className="vlm-preview-empty-title">{tt('preview.emptyTitle')}</p>
        <p className="vlm-preview-empty-hint">{tt('preview.emptyHint')}</p>
        <form
          className="vlm-preview-manual"
          onSubmit={(e) => { e.preventDefault(); submitManual(); }}
        >
          <input
            className="vlm-preview-url-input"
            placeholder={tt('preview.urlPlaceholder')}
            value={manualUrl}
            onChange={(e) => setManualUrl(e.target.value)}
            spellCheck={false}
            autoComplete="off"
          />
          <button type="submit" className="vlm-preview-go">{tt('preview.open')}</button>
        </form>
      </div>
    );
  }

  const ActiveIcon = iconFor(active.kind);

  return (
    <div className="vlm-preview" ref={wrapRef}>
      <div className="vlm-preview-bar">
        <button
          type="button"
          className="vlm-preview-source"
          onClick={() => setMenuOpen((v) => !v)}
          title={active.url}
        >
          <ActiveIcon size={13} strokeWidth={1.75} className="shrink-0" />
          <span className="min-w-0 flex-1 truncate text-left">{active.label}</span>
          <ChevronDown size={12} strokeWidth={2} className="shrink-0 opacity-60" />
        </button>

        <button
          type="button"
          className="vlm-preview-btn"
          onClick={requestReload}
          title={tt('preview.reload')}
          aria-label={tt('preview.reload')}
        >
          <RotateCw size={13} strokeWidth={1.75} className={loading ? 'animate-spin' : undefined} />
        </button>
        <button
          type="button"
          className="vlm-preview-btn"
          onClick={() => void capture()}
          title={tt('preview.captureTitle')}
          aria-label={tt('preview.capture')}
        >
          <Camera size={13} strokeWidth={1.75} />
        </button>
        <button
          type="button"
          className="vlm-preview-btn"
          onClick={openExternal}
          title={tt('preview.openExternal')}
          aria-label={tt('preview.openExternal')}
        >
          <ExternalLink size={13} strokeWidth={1.75} />
        </button>

        {menuOpen && (
          <div className="vlm-preview-menu" role="menu">
            {sources.map((s) => {
              const Icon = iconFor(s.kind);
              return (
                <button
                  key={s.id}
                  type="button"
                  role="menuitem"
                  className={`vlm-preview-menu-item ${s.id === active.id ? 'is-active' : ''}`}
                  onClick={() => { setActive(s.id); setMenuOpen(false); }}
                  title={s.url}
                >
                  <Icon size={12} strokeWidth={1.75} className="shrink-0 opacity-70" />
                  <span className="min-w-0 flex-1 truncate text-left">{s.label}</span>
                </button>
              );
            })}
            <form
              className="vlm-preview-menu-manual"
              onSubmit={(e) => { e.preventDefault(); submitManual(); }}
            >
              <input
                className="vlm-preview-url-input"
                placeholder={tt('preview.urlPlaceholder')}
                value={manualUrl}
                onChange={(e) => setManualUrl(e.target.value)}
                spellCheck={false}
                autoComplete="off"
              />
            </form>
          </div>
        )}
      </div>

      <div className="vlm-preview-stage">
        {createElement('webview', {
          key: 'vlm-preview-webview',
          ref: attach,
          src: active.url,
          partition: 'preview',
          className: 'vlm-preview-webview',
        } as unknown as React.ClassAttributes<HTMLElement> & React.HTMLAttributes<HTMLElement>)}
        {failed && (
          <div className="vlm-preview-fail">
            <p className="vlm-preview-fail-title">{tt('preview.failTitle')}</p>
            <p className="vlm-preview-fail-msg">{failed}</p>
            <button type="button" className="vlm-preview-go" onClick={requestReload}>
              {tt('preview.retry')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
