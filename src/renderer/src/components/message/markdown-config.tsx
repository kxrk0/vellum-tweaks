import React from 'react';
import { FitTable } from './FitTable';
import remarkGfm from 'remark-gfm';
import type { PluggableList } from 'unified';
import { Info, Lightbulb, AlertTriangle, OctagonAlert, Megaphone, ArrowUpRight, type LucideIcon } from 'lucide-react';
import { MarkdownCodeBlock } from '../chat/MarkdownCodeBlock';
import { FindingsCard } from '../chat/FindingsCard';
import { withMarks } from '@/lib/emoji-marks';
import { loneBoldRun, headingIsSentence } from '@/lib/pseudo-heading';
import { host } from '@/lib/host';
import { iconForFile } from '@/lib/file-icon';
import { peekFile } from '@/lib/file-peek';
// Non-reactive `t()`: this map is a set of render functions, not components, so
// it cannot call a hook. The consumers (AssistantText, MarkdownCodeBlock) all
// subscribe via useT(), so a locale switch re-renders them and these strings
// with them — the same reasoning `describeToolEvent` uses.
import { t } from '@/i18n';
import { remarkCallouts } from '@/lib/remark-callouts';
import { ImageLightbox } from './ImageLightbox';

const CALLOUT_ICONS: Record<string, LucideIcon> = {
  note: Info,
  tip: Lightbulb,
  important: Megaphone,
  warning: AlertTriangle,
  caution: OctagonAlert,
};

/**
 * Does this inline-code string look like a workspace file reference
 * (`src/foo.ts`, `lib/a.py:42`, `dir/file.tsx:10-20`)? Requires a path
 * separator or a known-looking extension so ordinary identifiers
 * (`useState`, `npm run dev`) stay plain text.
 */
const FILE_REF_RE = /^([\w@.-]+(?:[/\\][\w@.-]+)+\.\w{1,6}|[\w@.-]+\.(?:ts|tsx|js|jsx|mjs|cjs|py|rs|go|java|rb|css|scss|html|json|yaml|yml|toml|md))(?::(\d+)(?:-\d+)?)?$/;

export function parseFileRef(text: string): { path: string; line?: number } | null {
  if (text.length > 200 || /\s/.test(text)) return null;
  const m = FILE_REF_RE.exec(text);
  if (!m) return null;
  const line = m[2] ? Number(m[2]) : undefined;
  return { path: m[1]!, line };
}

/**
 * Shared ReactMarkdown configuration for chat surfaces. Split out of
 * MessageBubble so the assistant body (AssistantText) and thinking blocks
 * import the same module-scope objects without dragging the whole bubble in.
 *
 * Everything here is hoisted to module scope on purpose: an inline
 * `[remarkGfm]` or `components={{...}}` literal re-allocates per render and
 * breaks ReactMarkdown's memoization — the entire markdown tree re-parsed on
 * every parent tick during streaming, which was measurable.
 */
export const REMARK_PLUGINS: PluggableList = [remarkGfm, remarkCallouts];

/**
 * MdImage — markdown images as framed, captioned, click-to-zoom figures.
 * Module-scope component so ANSWER_MARKDOWN's reference stays stable.
 */
function MdImage({ src, alt }: { src?: string; alt?: string }) {
  const [zoomed, setZoomed] = React.useState(false);
  if (!src) return null;
  return (
    <>
      <figure className="vlm-md-figure">
        <img
          src={src}
          alt={alt ?? ''}
          className="vlm-md-img"
          loading="lazy"
          onClick={() => setZoomed(true)}
        />
        {alt && <figcaption className="vlm-md-figcaption">{alt}</figcaption>}
      </figure>
      {zoomed && <ImageLightbox src={src} alt={alt ?? ''} onClose={() => setZoomed(false)} />}
    </>
  );
}

/**
 * ANSWER_MARKDOWN — primary assistant text; tighter typography, Shiki code
 * blocks, external links routed through main's shell.
 */
/** `**bold**`. Named at module scope so the paragraph renderer can recognise
 *  a child as one — react-markdown hands it the component, not a tag name. */
function MdStrong({ children }: { children?: React.ReactNode }) {
  return <strong className="vlm-md-strong">{children}</strong>;
}

export const ANSWER_MARKDOWN = {
  code({ children, className: cls, node }: { children?: React.ReactNode; className?: string; node?: { data?: { meta?: string | null } } }) {
    const isInline = !cls;
    if (isInline) {
      // File references become click-to-peek — the agent constantly cites
      // `path/to/file.ts:42` and dead text there is daily friction.
      const text = typeof children === 'string' ? children : null;
      const ref = text ? parseFileRef(text) : null;
      if (ref) {
        // The mark says what kind of file it is before the name does, and the
        // whole thing is one target: a dotted underline asked the reader to
        // notice a decoration, where a chip says "this is a thing you can
        // open" (user call 2026-09-14, with the reference).
        const Mark = iconForFile(ref.path);
        return (
          <code
            className="vlm-md-inline-code vlm-file-ref"
            role="button"
            tabIndex={0}
            title={t('changes.peek')}
            onClick={() => peekFile(ref.path, ref.line)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                peekFile(ref.path, ref.line);
              }
            }}
          >
            <Mark className="vlm-file-ref-icon" strokeWidth={1.9} aria-hidden />
            {children}
          </code>
        );
      }
      return <code className="vlm-md-inline-code">{children}</code>;
    }
    // react-markdown nests a string inside <code> for fenced blocks.
    // `cls` is `language-<lang>`; pull it out for Shiki. children may be
    // an array — concatenate text nodes defensively.
    const lang = cls?.replace(/^language-/, '');
    const codeText = Array.isArray(children)
      ? children.map((c) => (typeof c === 'string' ? c : '')).join('')
      : typeof children === 'string'
        ? children
        : '';
    // Fence meta (```ts title=src/foo.ts) — models cite the file a snippet
    // belongs to; surface it as a click-to-peek path in the block header.
    const meta = node?.data?.meta ?? '';
    const filePath = /(?:title|file(?:name)?)=("[^"]+"|\S+)/.exec(meta)?.[1]?.replace(/^"|"$/g, '');
    // A review's closing block is rows to act on, not code to copy.
    if (lang === 'findings') return <FindingsCard source={codeText} meta={meta} />;
    return <MarkdownCodeBlock code={codeText.replace(/\n$/, '')} lang={lang} filePath={filePath} />;
  },
  a({ children, href }: { children?: React.ReactNode; href?: string }) {
    const external = !!href && (href.startsWith('http://') || href.startsWith('https://'));
    // [label](src/foo.ts:42) — a workspace path in link position routes to
    // the peek overlay, same as inline-code file refs.
    const fileRef = !external && href ? parseFileRef(decodeURIComponent(href)) : null;
    if (fileRef) {
      return (
        <a
          href={href}
          className="vlm-md-link"
          onClick={(e: React.MouseEvent) => {
            e.preventDefault();
            peekFile(fileRef.path, fileRef.line);
          }}
        >
          {children}
        </a>
      );
    }
    return (
      <a
        href={href}
        className="vlm-md-link"
        target="_blank"
        rel="noreferrer"
        onClick={(e: React.MouseEvent) => {
          // Electron renderer's webPreferences.webSecurity blocks direct
          // window-opens for cross-origin URLs. Route through main's shell.
          if (!href) return;
          // Allow chat:// / vellum:// deep links to use default routing.
          if (external) {
            e.preventDefault();
            host.send({ type: 'open-external', url: href });
          }
        }}
      >
        {children}
        {external && <ArrowUpRight size={10} strokeWidth={2} className="vlm-md-link-ext" aria-hidden />}
      </a>
    );
  },
  p({ children }: { children?: React.ReactNode }) {
    // A paragraph that is ONE bold run is never emphasis: short, it is the
    // heading the model meant by `**Setup**`; long, it is a sentence it
    // marked bold, which emphasises nothing and is set as prose. See
    // lib/pseudo-heading.
    const lone = loneBoldRun(children, MdStrong);
    return (
      <p className={lone ? `vlm-md-p vlm-md-p--${lone}` : 'vlm-md-p'}>{withMarks(children)}</p>
    );
  },
  ul({ children }: { children?: React.ReactNode }) {
    return <ul className="vlm-md-ul">{children}</ul>;
  },
  ol({ children }: { children?: React.ReactNode }) {
    return <ol className="vlm-md-ol">{children}</ol>;
  },
  li({ children }: { children?: React.ReactNode }) {
    return <li className="vlm-md-li">{withMarks(children)}</li>;
  },
  // A heading that is a SENTENCE is prose the model marked with a `#`. It is
  // set as prose, for the same reason a bold sentence is: otherwise it is a
  // second, louder voice in the middle of the answer. See lib/pseudo-heading.
  h1({ children }: { children?: React.ReactNode }) {
    if (headingIsSentence(children)) return <p className="vlm-md-p">{withMarks(children)}</p>;
    return <h1 className="vlm-md-h vlm-md-h1">{children}</h1>;
  },
  h2({ children }: { children?: React.ReactNode }) {
    if (headingIsSentence(children)) return <p className="vlm-md-p">{withMarks(children)}</p>;
    return <h2 className="vlm-md-h vlm-md-h2">{children}</h2>;
  },
  h3({ children }: { children?: React.ReactNode }) {
    if (headingIsSentence(children)) return <p className="vlm-md-p">{withMarks(children)}</p>;
    return <h3 className="vlm-md-h vlm-md-h3">{children}</h3>;
  },
  h4({ children }: { children?: React.ReactNode }) {
    if (headingIsSentence(children)) return <p className="vlm-md-p">{withMarks(children)}</p>;
    return <h4 className="vlm-md-h vlm-md-h4">{children}</h4>;
  },
  blockquote(props: { children?: React.ReactNode; 'data-callout'?: string }) {
    const kind = props['data-callout'];
    if (kind) {
      const Icon = CALLOUT_ICONS[kind] ?? Info;
      return (
        <blockquote className={`vlm-md-callout vlm-md-callout--${kind}`}>
          <span className="vlm-md-callout-head">
            <Icon size={13} strokeWidth={2} aria-hidden />
            {kind}
          </span>
          {props.children}
        </blockquote>
      );
    }
    return <blockquote className="vlm-md-blockquote">{props.children}</blockquote>;
  },
  hr() {
    return <hr className="vlm-md-hr" />;
  },
  img({ src, alt }: { src?: string; alt?: string }) {
    return <MdImage src={src} alt={alt} />;
  },
  strong: MdStrong,
  // `em` had no class, so emphasis was whatever the browser does with italic
  // — which against 14px body ink is close to nothing.
  em({ children }: { children?: React.ReactNode }) {
    return <em className="vlm-md-em">{children}</em>;
  },
  table: FitTable,
  th({ children, style }: { children?: React.ReactNode; style?: React.CSSProperties }) {
    return <th className="vlm-md-th" style={style}>{withMarks(children)}</th>;
  },
  td({ children, style }: { children?: React.ReactNode; style?: React.CSSProperties }) {
    return <td className="vlm-md-td" style={style}>{withMarks(children)}</td>;
  },
} as const;

/** THINKING_MARKDOWN — collapsible "thought" block; uses cot-* classes. */
export const THINKING_MARKDOWN = {
  code({ children, className: cls }: { children?: React.ReactNode; className?: string }) {
    const isInline = !cls;
    if (isInline) {
      return (
        <code
          // Never `whitespace-nowrap`: reasoning quotes whole expressions
          // inline, and one of those wider than the panel made the whole
          // thought scroll sideways (user screenshot 2026-09-14). It wraps,
          // and breaks mid-token when a token is the thing that is too long.
          className="rounded bg-bg-elevated px-1 py-0.5 font-mono text-[11.5px] text-text-primary [overflow-wrap:anywhere] [word-break:break-word]"
          style={{ fontFamily: "'Geist Mono Variable', ui-monospace, monospace" }}
        >
          {children}
        </code>
      );
    }
    return (
      <div className="vlm-code-block my-2">
        <pre>
          <code className={cls}>{children}</code>
        </pre>
      </div>
    );
  },
  a({ children, href }: { children?: React.ReactNode; href?: string }) {
    return (
      <a
        href={href}
        className="text-text-secondary underline decoration-text-muted underline-offset-2 hover:decoration-text-secondary"
        onClick={(e: React.MouseEvent) => {
          e.preventDefault();
          if (!href) return;
          // Same routing as ANSWER_MARKDOWN — main's shell.openExternal
          // is the only path that actually launches the user's default
          // browser from inside Electron's renderer process.
          if (href.startsWith('http://') || href.startsWith('https://')) {
            host.send({ type: 'open-external', url: href });
          }
        }}
      >
        {children}
      </a>
    );
  },
  h1({ children }: { children?: React.ReactNode }) { return <h1 className="cot-heading">{children}</h1>; },
  h2({ children }: { children?: React.ReactNode }) { return <h2 className="cot-heading">{children}</h2>; },
  h3({ children }: { children?: React.ReactNode }) { return <h3 className="cot-heading cot-heading-sm">{children}</h3>; },
  h4({ children }: { children?: React.ReactNode }) { return <h4 className="cot-heading cot-heading-sm">{children}</h4>; },
  p({ children }: { children?: React.ReactNode }) { return <p className="cot-p">{children}</p>; },
  ul({ children }: { children?: React.ReactNode }) { return <ul className="cot-list cot-ul">{children}</ul>; },
  ol({ children }: { children?: React.ReactNode }) { return <ol className="cot-list cot-ol">{children}</ol>; },
  li({ children }: { children?: React.ReactNode }) { return <li className="cot-li">{children}</li>; },
  blockquote({ children }: { children?: React.ReactNode }) {
    return (
      <blockquote className="border-l-2 border-border-default pl-3 italic text-text-secondary">
        {children}
      </blockquote>
    );
  }
} as const;
