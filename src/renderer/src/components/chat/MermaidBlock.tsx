import { useEffect, useId, useState } from 'react';

/**
 * MermaidBlock — renders ```mermaid fences as real diagrams. The library
 * (~1.5MB) loads lazily on the first diagram, themed from the app's CSS
 * tokens at init so diagrams follow the monochrome surfaces. Any parse or
 * render error falls back to the plain fenced-code presentation upstream
 * (we signal it via onError), so a half-streamed or invalid diagram never
 * breaks the message layout.
 */

let mermaidPromise: Promise<typeof import('mermaid')['default']> | null = null;

// initialize() snapshots the theme tokens — drop the cached instance when
// the app theme flips so the NEXT diagram re-inits with fresh colours.
// (Already-rendered diagrams keep their paint; acceptable.)
if (typeof window !== 'undefined' && typeof MutationObserver !== 'undefined') {
  new MutationObserver(() => {
    mermaidPromise = null;
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

function getMermaid(): Promise<typeof import('mermaid')['default']> {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid').then(({ default: mermaid }) => {
      const css = getComputedStyle(document.documentElement);
      const v = (name: string, fallback: string): string =>
        css.getPropertyValue(name).trim() || fallback;
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: 'base',
        themeVariables: {
          background: v('--bg-elevated', '#1d1d1d'),
          primaryColor: v('--bg-overlay', '#262626'),
          primaryTextColor: v('--text-primary', '#fff'),
          primaryBorderColor: v('--border-strong', '#404040'),
          lineColor: v('--text-tertiary', '#737373'),
          secondaryColor: v('--bg-surface', '#161616'),
          tertiaryColor: v('--bg-elevated', '#1d1d1d'),
          fontFamily: 'Geist Variable, sans-serif',
          fontSize: '13px',
        },
      });
      return mermaid;
    });
  }
  return mermaidPromise;
}

interface Props {
  code: string;
  /** Shown until the first successful render (and forever if every render
   *  fails) — the plain fenced-code presentation. */
  fallback: React.ReactNode;
}

export function MermaidBlock({ code, fallback }: Props) {
  const [svg, setSvg] = useState<string | null>(null);
  const idBase = useId().replace(/[^a-zA-Z0-9]/g, '');

  useEffect(() => {
    let cancelled = false;
    // Debounce like the Shiki path — a streaming diagram re-renders only
    // after the source stops growing. Failures keep the previous svg (or
    // the fallback) — a half-streamed diagram never blanks the block.
    const timer = setTimeout(() => {
      void getMermaid()
        .then((mermaid) => mermaid.render(`vlm-mmd-${idBase}`, code))
        .then(({ svg: out }) => {
          if (!cancelled) setSvg(out);
        })
        .catch(() => {
          /* keep whatever is showing */
        });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [code, idBase]);

  if (!svg) return <>{fallback}</>;
  return (
    <div
      className="vlm-md-mermaid"
      // Mermaid output is SVG it generated under securityLevel: 'strict'
      // (HTML labels and scripts disabled). Safe to mount.
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
