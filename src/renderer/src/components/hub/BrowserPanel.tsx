import { createElement, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, RotateCw, Globe, TriangleAlert } from 'lucide-react';
import { useT } from '@/i18n';

/**
 * BrowserPanel — the rail's browser tab as a real browser (Cursor #39):
 * address bar + back/forward/reload over a live <webview> in the hardened
 * `preview` partition. Until the user navigates somewhere it shows the
 * agent browser's current page as a snapshot — the tab stays useful as the
 * agent's eyes even before it becomes the user's.
 */

interface WebviewTag extends HTMLElement {
  reload(): void;
  getURL(): string;
  canGoBack(): boolean;
  canGoForward(): boolean;
  goBack(): void;
  goForward(): void;
}

export function BrowserPanel() {
  const tt = useT();
  const [url, setUrl] = useState<string | null>(null);
  const [address, setAddress] = useState('');
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [nav, setNav] = useState({ back: false, forward: false });
  const [shot, setShot] = useState<{ base64: string; url: string } | null>(null);
  const webviewRef = useRef<WebviewTag | null>(null);
  const readyRef = useRef(false);

  // Agent-browser snapshot fills the empty state (no user navigation yet).
  useEffect(() => {
    if (url) return;
    let stopped = false;
    const poll = async (): Promise<void> => {
      try {
        const s = await window.api.agentBrowser.snapshot();
        if (!stopped) setShot(s);
      } catch {
        if (!stopped) setShot(null);
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 4000);
    return () => { stopped = true; clearInterval(timer); };
  }, [url]);

  const attach = useCallback((el: WebviewTag | null) => {
    webviewRef.current = el;
    readyRef.current = false;
    if (!el) return;
    el.addEventListener('dom-ready', () => {
      readyRef.current = true;
      setNav({ back: el.canGoBack(), forward: el.canGoForward() });
    });
    el.addEventListener('did-start-loading', () => { setLoading(true); setFailed(null); });
    el.addEventListener('did-stop-loading', () => setLoading(false));
    el.addEventListener('did-navigate', (e: Event) => {
      const next = (e as unknown as { url?: string }).url;
      if (next) setAddress(next);
      if (readyRef.current) setNav({ back: el.canGoBack(), forward: el.canGoForward() });
    });
    el.addEventListener('did-fail-load', (e: Event) => {
      const ev = e as unknown as { errorCode?: number; errorDescription?: string; isMainFrame?: boolean };
      if (ev.errorCode === -3 || ev.isMainFrame === false) return;
      setLoading(false);
      setFailed(String(ev.errorDescription ?? 'load failed'));
    });
  }, []);

  const commit = useCallback(() => {
    const raw = address.trim();
    if (!raw) return;
    const next = /^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`;
    setFailed(null);
    setUrl(next);
    setAddress(next);
  }, [address]);

  const safe = useCallback((fn: (wv: WebviewTag) => void) => {
    const wv = webviewRef.current;
    if (!wv || !readyRef.current) return;
    try { fn(wv); } catch { /* raced teardown */ }
  }, []);

  return (
    <div className="vlm-preview">
      <div className="vlm-preview-bar">
        <button
          type="button"
          className="vlm-preview-btn"
          disabled={!nav.back}
          onClick={() => safe((wv) => wv.goBack())}
          title={tt('browser.back')}
          aria-label={tt('browser.back')}
        >
          <ArrowLeft size={13} strokeWidth={1.75} />
        </button>
        <button
          type="button"
          className="vlm-preview-btn"
          disabled={!nav.forward}
          onClick={() => safe((wv) => wv.goForward())}
          title={tt('browser.forward')}
          aria-label={tt('browser.forward')}
        >
          <ArrowRight size={13} strokeWidth={1.75} />
        </button>
        <button
          type="button"
          className="vlm-preview-btn"
          disabled={!url}
          onClick={() => safe((wv) => wv.reload())}
          title={tt('preview.reload')}
          aria-label={tt('preview.reload')}
        >
          <RotateCw size={13} strokeWidth={1.75} className={loading ? 'animate-spin' : undefined} />
        </button>
        <div className="vlm-preview-address-wrap">
          <Globe size={13} strokeWidth={1.75} className="shrink-0 opacity-70" />
          <input
            className="vlm-preview-address"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') commit(); }}
            onFocus={(e) => e.currentTarget.select()}
            placeholder={tt('browser.urlPlaceholder')}
            aria-label={tt('browser.urlPlaceholder')}
            spellCheck={false}
            autoComplete="off"
          />
        </div>
      </div>

      {url ? (
        <div className="vlm-preview-stage">
          {createElement('webview', {
            key: 'vlm-rail-browser-webview',
            ref: attach,
            src: url,
            partition: 'preview',
            className: 'vlm-preview-webview',
          } as unknown as React.ClassAttributes<HTMLElement> & React.HTMLAttributes<HTMLElement>)}
          {failed && (
            <div className="vlm-preview-fail">
              <TriangleAlert size={18} strokeWidth={1.5} className="mb-1 opacity-50" aria-hidden />
              <p className="vlm-preview-fail-title">{tt('preview.failTitle')}</p>
              <p className="vlm-preview-fail-msg">{failed}</p>
              <button type="button" className="vlm-preview-go" onClick={() => safe((wv) => wv.reload())}>
                {tt('preview.retry')}
              </button>
            </div>
          )}
        </div>
      ) : shot ? (
        <div className="vlm-rail-browser">
          <div className="vlm-rail-browser-url" title={shot.url}>
            <span className="min-w-0 flex-1 truncate">{shot.url}</span>
          </div>
          <img
            src={`data:image/jpeg;base64,${shot.base64}`}
            alt={shot.url}
            className="vlm-rail-browser-img"
          />
        </div>
      ) : (
        <div className="vlm-preview-empty">
          <Globe size={22} strokeWidth={1.5} className="opacity-40" />
          <p className="vlm-preview-empty-hint">{tt('browser.emptyHint')}</p>
        </div>
      )}
    </div>
  );
}
