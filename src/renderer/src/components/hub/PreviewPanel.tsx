import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCw, ExternalLink, Check, ChevronDown, Camera, Globe, FileCode2, Link2, TriangleAlert, MessageSquarePlus, ArrowLeft, ArrowRight } from 'lucide-react';
import { usePreview, type PreviewSource } from '@/stores/preview';
import { useT } from '@/i18n';
import { isOwnAppUrl } from '@/lib/preview-url';
import { setRailWebview, type RailWebview } from '@/lib/rail-webview';
import { AgentCursor } from './AgentCursor';
import { toast } from '@/lib/toast';

/**
 * PreviewPanel — the rail's Browser tab.
 *
 * This was two tabs. "Preview" opened what the agent produced (a dev server it
 * sniffed, an HTML file it wrote) and "Browser" was for typing a URL — but both
 * were <webview>s in the same hardened partition, both had an address bar, and
 * the only real difference was who chose the page. Two tabs for that is a
 * question the reader has to answer before every click. One tab: the agent's
 * work opens in it, and it browses.
 *
 * Renders the active preview source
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
  canGoBack(): boolean;
  canGoForward(): boolean;
  goBack(): void;
  goForward(): void;
}

/** The guest's URL, or null when it cannot say (torn down, not attached). */
function currentGuestUrl(el: WebviewTag): string | null {
  try {
    return el.getURL() || null;
  } catch {
    return null;
  }
}

/** Two spellings of one address: `http://a/` and `http://a`, an encoded space
 *  and a literal one. Unknown on either side counts as the same page, so a
 *  guest that cannot report its URL still shows its failure. */
function sameUrl(a: string, b: string | null): boolean {
  if (!b) return true;
  const norm = (u: string): string => {
    try {
      return decodeURI(new URL(u).href).replace(/\/$/, '');
    } catch {
      return u;
    }
  };
  return norm(a) === norm(b);
}

// ~6s of grace for a just-started dev server to bind before we call it failed.
const MAX_DEV_RETRIES = 10;
const DEV_RETRY_MS = 600;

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
  // History depth of the guest. Only meaningful once the user (or a link)
  // has navigated inside the page, which is exactly when a browser tab needs
  // it and a preview tab did not.
  const [nav, setNav] = useState({ back: false, forward: false });
  // reload()/getWebContentsId() throw until the guest is attached to the DOM
  // and 'dom-ready' has fired — a reload request arriving before then (a fast
  // dev-server poll, an asset write) used to crash the panel. Gate every
  // imperative call on this.
  const readyRef = useRef(false);
  // A freshly-sniffed dev server is often not accepting connections yet — the
  // URL surfaces in terminal output a beat before the server binds. Retry the
  // load a few times before giving up, so "agent starts dev server" doesn't
  // flash CONNECTION_REFUSED. Reset on a clean load or a source switch.
  const retryRef = useRef(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeKindRef = useRef<PreviewSource['kind'] | undefined>(active?.kind);
  activeKindRef.current = active?.kind;
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [manualUrl, setManualUrl] = useState('');
  // The address bar is a live, editable URL — it mirrors the active source but
  // the user can retype it (and navigate on Enter) like a browser bar.
  const [address, setAddress] = useState('');
  const [addressErr, setAddressErr] = useState(false);
  // Runtime errors captured from the guest — console errors + failed
  // sub-resource loads — so the user can hand them straight to the agent.
  const [issues, setIssues] = useState<string[]>([]);
  const [issuesOpen, setIssuesOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);

  // The tray listens only on the user's own app; a third-party page's console
  // is not ours to fix. A ref, so the stable callback below reads the current
  // page without re-binding the guest's listeners on every switch.
  const activeUrlRef = useRef<string | undefined>(undefined);
  activeUrlRef.current = active?.url;
  const pushIssue = useCallback((msg: string) => {
    const text = msg.trim();
    if (!text) return;
    if (!activeUrlRef.current || !isOwnAppUrl(activeUrlRef.current)) return;
    setIssues((prev) => (prev.includes(text) ? prev : [...prev, text].slice(-50)));
  }, []);

  /** reload() only once the guest is attached + dom-ready; a no-op (never a
   *  throw) otherwise — a pending src change will load the fresh page anyway. */
  const safeReload = useCallback(() => {
    const wv = webviewRef.current;
    if (!wv || !readyRef.current) return;
    try { wv.reload(); } catch { /* raced past dom-ready teardown */ }
  }, []);

  // Loading / failure lifecycle + runtime-error capture. Bound once; the
  // listeners read fresh state through their own event payloads and setState
  // updaters, so no stale-closure hazard.
  const attach = useCallback((el: WebviewTag | null) => {
    webviewRef.current = el;
    readyRef.current = false;
    // The agent drives THIS guest (see lib/rail-webview): its browser tool
    // used to run a second, hidden window, so the model reported opening a
    // page the user could not see.
    setRailWebview(el as unknown as RailWebview | null);
    if (!el) return;
    const syncNav = (): void => {
      try {
        setNav({ back: el.canGoBack(), forward: el.canGoForward() });
      } catch {
        // Guest torn down mid-navigation — the buttons simply stay as they are.
      }
    };
    // The address bar says where the page IS, the way a browser's does: a
    // link followed inside the page moves the guest and not the source, and
    // the bar used to go on showing where it started. Not while the user is
    // typing in it — that would take the address out from under them.
    const followAddress = (e: Event): void => {
      const ev = e as unknown as { url?: string; isMainFrame?: boolean };
      if (!ev.url || ev.isMainFrame === false) return;
      if (document.activeElement === addressRef.current) return;
      setAddress(ev.url);
    };
    el.addEventListener('dom-ready', () => { readyRef.current = true; syncNav(); });
    el.addEventListener('did-navigate', (e: Event) => { syncNav(); followAddress(e); });
    el.addEventListener('did-navigate-in-page', (e: Event) => { syncNav(); followAddress(e); });
    el.addEventListener('did-start-loading', () => { setLoading(true); setFailed(null); });
    el.addEventListener('did-stop-loading', () => setLoading(false));
    // Only a clean finish clears the retry budget — did-stop-loading fires on
    // failures too, so it can't be the success signal.
    // A page that finished loading is on screen, so no failure is.
    el.addEventListener('did-finish-load', () => { retryRef.current = 0; setFailed(null); });
    el.addEventListener('did-fail-load', (e: Event) => {
      const ev = e as unknown as {
        errorCode?: number; errorDescription?: string; validatedURL?: string; isMainFrame?: boolean;
      };
      // -3 is ERR_ABORTED — fired on every normal navigation/redirect; benign.
      if (ev.errorCode === -3) return;
      // A failure for a page the guest has already left: a load abandoned by
      // a source switch reports late, and used to lay "Couldn't load" over
      // the page that replaced it — a YouTube tab saying ERR_FILE_NOT_FOUND
      // for the file it was no longer showing.
      if (ev.validatedURL && !sameUrl(ev.validatedURL, currentGuestUrl(el))) return;
      // A broken asset (script/image) fails without the main frame failing —
      // log it as an issue but keep the page rendered.
      if (ev.isMainFrame === false) {
        pushIssue(`Failed to load ${ev.validatedURL ?? 'resource'} — ${ev.errorDescription ?? 'error'}`);
        return;
      }
      // Dev server not up yet — keep the spinner and retry a few times before
      // surfacing the failure.
      if (activeKindRef.current === 'dev' && retryRef.current < MAX_DEV_RETRIES) {
        retryRef.current += 1;
        setLoading(true);
        if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
        retryTimerRef.current = setTimeout(safeReload, DEV_RETRY_MS);
        return;
      }
      setLoading(false);
      setFailed(String(ev.errorDescription ?? 'load failed'));
    });
    el.addEventListener('console-message', (e: Event) => {
      const ev = e as unknown as { level?: number | string; message?: string };
      // Electron reports level 3 (or 'error' on newer builds) for console.error.
      if ((ev.level === 3 || ev.level === 'error') && ev.message) pushIssue(ev.message);
    });
  }, [pushIssue, safeReload]);

  // Imperative reload when the refresh button bumps the nonce (src is
  // unchanged, so React won't re-navigate on its own). A reload starts a fresh
  // page — drop stale issues.
  useEffect(() => {
    if (reloadNonce > 0) { safeReload(); setIssues([]); }
  }, [reloadNonce, safeReload]);

  // Switching source is a fresh page too — clear issues so they always reflect
  // what's on screen, and reset the dev-retry budget for the new target.
  const activeUrl = active?.url;
  useEffect(() => {
    setIssues([]);
    setIssuesOpen(false);
    setAddress(activeUrl ?? '');
    setAddressErr(false);
    retryRef.current = 0;
    if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null; }
  }, [activeUrl]);

  // Cancel a pending retry on unmount.
  useEffect(() => () => { if (retryTimerRef.current) clearTimeout(retryTimerRef.current); }, []);

  // Report the active preview (URL + console errors) to the agent so a live
  // preview becomes context the model can act on. Debounced — console errors
  // can stream in bursts.
  useEffect(() => {
    const t = setTimeout(() => {
      window.api?.preview?.reportState({ url: activeUrl ?? null, errors: issues.slice(0, 10) });
    }, 400);
    return () => clearTimeout(t);
  }, [activeUrl, issues]);

  // Panel gone (tab switched away) → no preview is on screen anymore.
  useEffect(() => () => { window.api?.preview?.reportState({ url: null, errors: [] }); }, []);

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

  // Address bar committed (Enter). Empty is an explicit error — the user asked
  // to see one rather than a silent stale page. A bare host gets http://.
  const commitAddress = useCallback(() => {
    const raw = address.trim();
    if (!raw) {
      setAddressErr(true);
      setFailed(tt('preview.emptyUrl'));
      return;
    }
    setAddressErr(false);
    const url = /^[a-z]+:\/\//i.test(raw) ? raw : `http://${raw}`;
    addManual(url);
  }, [address, addManual, tt]);

  const openExternal = useCallback(async () => {
    if (!active) return;
    // What is on screen, not where the source started. And through its own
    // door: `window.open` lets only http/https out, so a page the agent wrote
    // — a file:// — was dropped without a word.
    let url = active.url;
    const wv = webviewRef.current;
    if (wv && readyRef.current) {
      try {
        url = wv.getURL() || url;
      } catch {
        /* guest torn down — the source is still where it lives */
      }
    }
    const result = await window.api?.preview?.openExternal(url);
    if (result && !result.opened) toast.error(result.reason);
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

  // Hand the captured runtime errors to the composer as a fix request — the
  // agent build → preview → error → fix loop, closed by one click.
  const sendIssues = useCallback(() => {
    if (issues.length === 0 || !active) return;
    const body = issues.map((m) => `- ${m}`).join('\n');
    const text = `${tt('preview.fixPrompt', { label: active.label })}\n\n${body}`;
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
  }, [issues, active, tt]);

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
        {/* Back/forward/reload sit BEFORE the address, where three decades of
            browsers have put them. Capture and open-external stay on the right:
            those are this app's own actions, not navigation. */}
        <button
          type="button"
          className="vlm-preview-btn"
          onClick={() => { try { webviewRef.current?.goBack(); } catch { /* gone */ } }}
          disabled={!nav.back}
          title={tt('browser.back')}
          aria-label={tt('browser.back')}
        >
          <ArrowLeft size={13} strokeWidth={1.75} />
        </button>
        <button
          type="button"
          className="vlm-preview-btn"
          onClick={() => { try { webviewRef.current?.goForward(); } catch { /* gone */ } }}
          disabled={!nav.forward}
          title={tt('browser.forward')}
          aria-label={tt('browser.forward')}
        >
          <ArrowRight size={13} strokeWidth={1.75} />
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
        <div className={`vlm-preview-address-wrap ${addressErr ? 'is-error' : ''}`}>
          <ActiveIcon size={13} strokeWidth={1.75} className="shrink-0 opacity-70" />
          <input
            ref={addressRef}
            className="vlm-preview-address"
            value={address}
            onChange={(e) => { setAddress(e.target.value); if (addressErr) setAddressErr(false); }}
            onKeyDown={(e) => { if (e.key === 'Enter') commitAddress(); }}
            onFocus={(e) => e.currentTarget.select()}
            placeholder={tt('preview.urlPlaceholder')}
            aria-label={tt('preview.addressLabel')}
            spellCheck={false}
            autoComplete="off"
          />
          {sources.length > 1 && (
            <button
              type="button"
              className="vlm-preview-chevron"
              onClick={() => setMenuOpen((v) => !v)}
              title={tt('preview.switchSource')}
              aria-label={tt('preview.switchSource')}
            >
              <ChevronDown size={12} strokeWidth={2} className="opacity-60" />
            </button>
          )}
        </div>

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
          onClick={() => void openExternal()}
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
                  {s.id === active.id && <Check size={11} strokeWidth={2} aria-hidden />}
                </button>
              );
            })}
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
        {/* Where the agent just touched this page. Inert, above the guest. */}
        <AgentCursor />
        {failed && (
          <div className="vlm-preview-fail">
            <TriangleAlert size={18} strokeWidth={1.5} className="mb-1 opacity-50" aria-hidden />
            <p className="vlm-preview-fail-title">{tt('preview.failTitle')}</p>
            <p className="vlm-preview-fail-msg">{failed}</p>
            <button type="button" className="vlm-preview-go" onClick={requestReload}>
              {tt('preview.retry')}
            </button>
          </div>
        )}
      </div>

      {issues.length > 0 && (
        <div className="vlm-preview-issues">
          <div className="vlm-preview-issues-bar">
            <button
              type="button"
              className="vlm-preview-issues-toggle"
              onClick={() => setIssuesOpen((v) => !v)}
            >
              <TriangleAlert size={12} strokeWidth={2} className="shrink-0" />
              <span>{tt('preview.issues', { n: issues.length })}</span>
              <ChevronDown
                size={11}
                strokeWidth={2}
                className={`shrink-0 opacity-60 transition-transform ${issuesOpen ? 'rotate-180' : ''}`}
              />
            </button>
            <button type="button" className="vlm-preview-issues-send" onClick={sendIssues}>
              <MessageSquarePlus size={12} strokeWidth={1.75} />
              <span>{tt('preview.sendToChat')}</span>
            </button>
          </div>
          {issuesOpen && (
            <ul className="vlm-preview-issues-list">
              {issues.map((m, i) => (
                <li key={i} title={m}>{m}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
