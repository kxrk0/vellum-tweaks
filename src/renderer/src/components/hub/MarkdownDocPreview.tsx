import { createContext, memo, useContext, useLayoutEffect, useMemo, useRef, type ReactNode, type MouseEvent } from 'react';
import ReactMarkdown from 'react-markdown';
import { ImageOff, ArrowUpRight } from 'lucide-react';
import { ANSWER_MARKDOWN, REMARK_PLUGINS } from '../message/markdown-config';
import { MarkdownCodeBlock } from '../chat/MarkdownCodeBlock';
import { withMarks } from '@/lib/emoji-marks';
import { textOf } from '@/lib/pseudo-heading';
import { splitFrontmatter, resolveDocLink, headingSlug } from '@/lib/markdown-doc';
import { peekFile } from '@/lib/file-peek';
import { host } from '@/lib/host';
import { useT, t } from '@/i18n';

/**
 * A Markdown file, read as the document it is.
 *
 * The chat's renderer is tuned for a model's ANSWER: it demotes a heading
 * written as a sentence to prose and reads a lone bold line as a heading,
 * because models write both by accident. A file someone authored means its
 * headings, so this keeps the chat's register — the same ink, code blocks and
 * callouts — and drops the guessing. Links resolve against the document's own
 * folder, headings carry the ids GitHub gives them, and frontmatter is a
 * quiet ledger above the text rather than a paragraph of `key: value`.
 */

/** The workspace-relative path of the document being shown, for its links. */
const DocPathContext = createContext('');

function scrollToAnchor(from: HTMLElement, id: string): void {
  const doc = from.closest('.vlm-doc');
  const target = doc?.querySelector(`[id="${CSS.escape(id)}"]`);
  if (!target) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  target.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
}

function DocLinkView({ href, children }: { href?: string; children?: ReactNode }) {
  const docPath = useContext(DocPathContext);
  const link = href ? resolveDocLink(docPath, href) : ({ kind: 'unsupported' } as const);
  if (link.kind === 'unsupported') {
    // A link this reader cannot follow is still the author's words; it is set
    // as text, and says where it pointed.
    return (
      <span className="vlm-doc-deadlink" title={href ? `${href} — ${t('editor.linkUnsupported')}` : undefined}>
        {children}
      </span>
    );
  }
  const onClick = (e: MouseEvent<HTMLAnchorElement>): void => {
    e.preventDefault();
    if (link.kind === 'external') host.send({ type: 'open-external', url: link.url });
    else if (link.kind === 'anchor') scrollToAnchor(e.currentTarget, link.id);
    else peekFile(link.path, link.line);
  };
  return (
    <a href={href} className="vlm-md-link" onClick={onClick}>
      {children}
      {link.kind === 'external' && (
        <ArrowUpRight size={10} strokeWidth={2} className="vlm-md-link-ext" aria-hidden />
      )}
    </a>
  );
}

/**
 * An image is named, not drawn: the renderer's content policy admits only
 * `data:` images, so a workspace path or a badge URL would be a broken frame
 * in the packaged app and a picture in dev. The name and where it lives are
 * the honest part.
 */
function DocImage({ src, alt }: { src?: string; alt?: string }) {
  if (src?.startsWith('data:image/')) return <img src={src} alt={alt ?? ''} className="vlm-md-img" />;
  const name = alt || src?.split(/[\\/]/).pop() || '';
  return (
    <span className="vlm-doc-img" title={src}>
      <ImageOff size={13} strokeWidth={1.75} aria-hidden />
      <span className="vlm-doc-img-name">{name}</span>
      <span className="vlm-doc-img-note">{t('editor.imageNotShown')}</span>
    </span>
  );
}

/**
 * A table that fits the pane with every word whole, or stacks.
 *
 * Squeezing columns until they fit broke words mid-letter at a narrow rail
 * ("Custo/mer"), and scrolling sideways hid the last column (user screenshot
 * 2026-09-25). So the table is measured against the pane each time the pane
 * changes: if its words fit whole, it stays a table; if not, each row becomes
 * a block with the column names above its cells. Measured before paint
 * (ResizeObserver), so a resize never shows the wrong one.
 */
function DocTable({ children }: { children?: ReactNode }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    const table = tableRef.current;
    if (!wrap || !table) return;
    // Every cell names its column, so the stacked form can say which is which.
    const heads = [...table.querySelectorAll('thead th')].map((th) => th.textContent?.trim() ?? '');
    table.querySelectorAll('tbody tr').forEach((tr) => {
      [...tr.children].forEach((cell, i) => cell.setAttribute('data-label', heads[i] ?? ''));
    });
    const fit = (): void => {
      wrap.classList.remove('is-stacked');
      if (table.scrollWidth > wrap.clientWidth + 1) wrap.classList.add('is-stacked');
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(wrap);
    return () => ro.disconnect();
  });
  return (
    <div ref={wrapRef} className="vlm-md-table-wrap">
      <table ref={tableRef} className="vlm-md-table">{children}</table>
    </div>
  );
}

function heading(Tag: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6', className: string) {
  return function DocHeading({ children }: { children?: ReactNode }) {
    return (
      <Tag id={headingSlug(textOf(children))} className={`vlm-md-h ${className}`}>
        {children}
      </Tag>
    );
  };
}

/** Module scope so ReactMarkdown's component map keeps its identity. */
const DOC_MARKDOWN = {
  ...ANSWER_MARKDOWN,
  p({ children }: { children?: ReactNode }) {
    return <p className="vlm-md-p">{withMarks(children)}</p>;
  },
  h1: heading('h1', 'vlm-md-h1'),
  h2: heading('h2', 'vlm-md-h2'),
  h3: heading('h3', 'vlm-md-h3'),
  h4: heading('h4', 'vlm-md-h4'),
  h5: heading('h5', 'vlm-md-h4'),
  h6: heading('h6', 'vlm-md-h4'),
  a: DocLinkView,
  img: DocImage,
  table: DocTable,
};

export const MarkdownDocPreview = memo(function MarkdownDocPreview({
  path,
  source,
}: {
  /** Workspace-relative path; links inside resolve against its folder. */
  path: string;
  source: string;
}) {
  const tt = useT();
  const { frontmatter, body } = useMemo(() => splitFrontmatter(source), [source]);
  const empty = frontmatter.kind === 'none' && body.trim() === '';

  return (
    <div className="vlm-doc-scroll" tabIndex={0} aria-label={tt('editor.previewOf', { path })}>
      <article className="vlm-doc">
        {frontmatter.kind === 'fields' && (
          <dl className="vlm-doc-meta">
            {frontmatter.fields.map(([key, value], i) => (
              <div key={`${key}:${i}`} className="vlm-doc-meta-row">
                <dt>{key}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {frontmatter.kind === 'raw' && (
          <div className="vlm-doc-meta-raw">
            <MarkdownCodeBlock code={frontmatter.text} lang="yaml" />
          </div>
        )}
        {empty ? (
          <p className="vlm-doc-empty">{tt('editor.docEmpty')}</p>
        ) : (
          <DocPathContext.Provider value={path}>
            <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={DOC_MARKDOWN}>
              {body}
            </ReactMarkdown>
          </DocPathContext.Provider>
        )}
      </article>
    </div>
  );
});
