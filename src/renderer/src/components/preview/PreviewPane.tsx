import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { RefreshCw, Camera } from 'lucide-react';
import { cn } from '@/lib/cn';
import { t } from '@/i18n';

const STORAGE_KEY = 'vellum.preview.url';

/**
 * Localhost Preview pane — renders a <webview> Electron tag inside the
 * left pane so the developer can preview a local dev server without
 * switching apps.
 *
 * - URL persisted to localStorage.
 * - Capture button calls webview.capturePage() and dispatches a custom
 *   event ('vlm:preview-capture') so ChatInput (or any listener) can
 *   pick up the image as a base64 attachment.
 * - Error state shown when the page fails to load.
 * - Load events wired via addEventListener (not JSX props) to avoid
 *   Electron-specific attribute type errors in the renderer tsconfig.
 */

// Electron's WebviewTag exposes APIs not present on HTMLWebViewElement.
// We access them through an unknown cast to avoid importing Electron types
// in the renderer bundle.
type WebviewEl = HTMLWebViewElement & {
  reload(): void;
  capturePage(): Promise<{ toDataURL(): string }>;
};

export function PreviewPane(): ReactElement {
  const [url, setUrl] = useState<string>(() => {
    try { return localStorage.getItem(STORAGE_KEY) ?? ''; } catch { return ''; }
  });
  const [inputValue, setInputValue] = useState<string>(url);
  const [loadError, setLoadError] = useState(false);
  const webviewRef = useRef<HTMLWebViewElement | null>(null);

  // Persist URL to localStorage whenever it changes.
  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, url); } catch { /* ignore */ }
  }, [url]);

  // Wire load/fail events via addEventListener — Electron's webview events
  // are not part of the standard HTMLWebViewElement React prop interface.
  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv) return;
    const onFail = () => setLoadError(true);
    const onCommit = () => setLoadError(false);
    wv.addEventListener('did-fail-load', onFail);
    wv.addEventListener('load-commit', onCommit);
    return () => {
      wv.removeEventListener('did-fail-load', onFail);
      wv.removeEventListener('load-commit', onCommit);
    };
  });

  const commit = useCallback((raw: string) => {
    const trimmed = raw.trim();
    // Prepend http:// if the user typed a bare host.
    const normalized =
      trimmed && !trimmed.startsWith('http://') && !trimmed.startsWith('https://')
        ? `http://${trimmed}`
        : trimmed;
    setUrl(normalized);
    setInputValue(normalized);
    setLoadError(false);
  }, []);

  const reload = useCallback(() => {
    const wv = webviewRef.current as WebviewEl | null;
    if (wv && url) {
      setLoadError(false);
      wv.reload();
    }
  }, [url]);

  const capture = useCallback(async () => {
    const wv = webviewRef.current as WebviewEl | null;
    if (!wv) return;
    const nativeImage = await wv.capturePage();
    const dataUrl = nativeImage.toDataURL();
    // Dispatch so any listener can ingest the screenshot as a chat attachment.
    window.dispatchEvent(new CustomEvent('vlm:preview-capture', { detail: { dataUrl } }));
  }, []);

  const hasUrl = !!url;

  return (
    <div className="vlm-preview-pane bg-bg-surface">
      {/* URL bar */}
      <div className="vlm-preview-header flex h-9 shrink-0 items-center gap-1.5 border-b border-border-faint px-2">
        <input
          type="text"
          className="vlm-preview-url-input min-w-0 flex-1"
          placeholder={t('preview.urlPlaceholder')}
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit(inputValue);
          }}
          onBlur={() => commit(inputValue)}
          spellCheck={false}
          aria-label={t('preview.urlLabel')}
        />
        <button
          type="button"
          onClick={reload}
          disabled={!hasUrl}
          title={t('preview.reload')}
          aria-label={t('preview.reload')}
          className={cn(
            'grid h-6 w-6 shrink-0 place-items-center rounded transition-colors',
            hasUrl
              ? 'text-text-tertiary hover:bg-bg-elevated hover:text-text-primary'
              : 'cursor-default text-text-muted/30'
          )}
        >
          <RefreshCw className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={() => void capture()}
          disabled={!hasUrl}
          title={t('preview.captureTitle')}
          aria-label={t('preview.capture')}
          className={cn(
            'grid h-6 w-6 shrink-0 place-items-center rounded transition-colors',
            hasUrl
              ? 'text-text-tertiary hover:bg-bg-elevated hover:text-text-primary'
              : 'cursor-default text-text-muted/30'
          )}
        >
          <Camera className="h-3 w-3" />
        </button>
      </div>

      {/* Body */}
      <div className="vlm-preview-webview relative overflow-hidden">
        {!hasUrl && (
          <div className="flex h-full items-center justify-center px-6 text-center">
            <span className="text-[12px] leading-relaxed text-text-muted">
              {t('preview.enterUrl')}
            </span>
          </div>
        )}
        {hasUrl && loadError && (
          <div className="flex h-full items-center justify-center px-6 text-center">
            <span className="text-[12px] leading-relaxed text-text-muted">
              {t('preview.loadError', { url })}
            </span>
          </div>
        )}
        {hasUrl && (
          <webview
            ref={webviewRef}
            src={url}
            allowpopups={true}
            style={{ width: '100%', height: '100%', display: loadError ? 'none' : 'flex' }}
          />
        )}
      </div>
    </div>
  );
}
