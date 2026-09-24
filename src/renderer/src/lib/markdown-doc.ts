/**
 * The pure half of the rail editor's Markdown preview: what a document's
 * frontmatter says, where one of its links points, and the id a heading is
 * reached by. The component in `hub/MarkdownDocPreview.tsx` only draws what
 * these return.
 */

/** Extensions the rail editor opens in Preview by default. `.mdx` is left out
 *  on purpose: its JSX would be shown as prose. */
export function isMarkdownPath(path: string): boolean {
  return /\.(md|markdown)$/i.test(path);
}

export type Frontmatter =
  | { kind: 'none' }
  /** Flat `key: value` pairs, in the order written. */
  | { kind: 'fields'; fields: Array<[string, string]> }
  /** A block this reader does not model (nested maps, anchors): shown as-is. */
  | { kind: 'raw'; text: string };

export interface SplitDocument {
  frontmatter: Frontmatter;
  body: string;
}

const FENCE = /^---[ \t]*$/;
const CLOSE = /^(---|\.\.\.)[ \t]*$/;
const KEY_LINE = /^([A-Za-z0-9_][\w.-]*):(?:[ \t]+(.*))?$/;

function unquote(value: string): string {
  const v = value.trim();
  if (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) {
    return v.slice(1, -1);
  }
  return v;
}

/**
 * Split a leading YAML frontmatter block from the body.
 *
 * Only the shape skills, agents and docs sites actually write is read as
 * fields: top-level `key: value`, a `|` or `>` block under a key, and `- item`
 * lists under a key. Anything else inside the fences comes back `raw`, so the
 * preview shows it verbatim rather than a wrong reading of it. A block with no
 * closing fence is not frontmatter at all.
 */
export function splitFrontmatter(source: string): SplitDocument {
  const text = source.replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  if (lines.length < 2 || !FENCE.test(lines[0] ?? '')) return { frontmatter: { kind: 'none' }, body: text };
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (CLOSE.test(lines[i] ?? '')) {
      end = i;
      break;
    }
  }
  if (end === -1) return { frontmatter: { kind: 'none' }, body: text };

  const inner = lines.slice(1, end);
  const body = lines.slice(end + 1).join('\n').replace(/^\n+/, '');
  const raw = { frontmatter: { kind: 'raw', text: inner.join('\n') } as Frontmatter, body };

  const fields: Array<[string, string]> = [];
  /** How the value under the current key continues: a block scalar keeps or
   *  folds its lines, a list collects items. */
  let mode: 'none' | 'literal' | 'folded' | 'list' = 'none';
  for (const line of inner) {
    if (line.trim() === '') {
      if (mode === 'literal' && fields.length > 0) fields[fields.length - 1]![1] += '\n';
      continue;
    }
    if (line.trimStart().startsWith('#') && !/^\s/.test(line)) continue;
    const key = KEY_LINE.exec(line);
    if (key) {
      const value = key[2] ?? '';
      if (value === '|' || value === '|-') {
        mode = 'literal';
        fields.push([key[1]!, '']);
      } else if (value === '>' || value === '>-') {
        mode = 'folded';
        fields.push([key[1]!, '']);
      } else if (value === '') {
        mode = 'list';
        fields.push([key[1]!, '']);
      } else {
        mode = 'none';
        fields.push([key[1]!, unquote(value)]);
      }
      continue;
    }
    const last = fields[fields.length - 1];
    if (!last || (!/^\s/.test(line) && !line.startsWith('- '))) return raw;
    const content = line.trim();
    if (mode === 'literal') {
      last[1] += (last[1] === '' || last[1].endsWith('\n') ? '' : '\n') + content;
    } else if (mode === 'folded') {
      last[1] += (last[1] === '' ? '' : ' ') + content;
    } else if (mode === 'list' && content.startsWith('- ')) {
      last[1] += (last[1] === '' ? '' : ', ') + unquote(content.slice(2));
    } else {
      // An indented line under a plain scalar, or a nested map: not a shape
      // this reads, so none of it is presented as read.
      return raw;
    }
  }
  const trimmed = fields.map(([k, v]) => [k, v.replace(/\n+$/, '')] as [string, string]);
  return { frontmatter: trimmed.length > 0 ? { kind: 'fields', fields: trimmed } : { kind: 'none' }, body };
}

export type DocLink =
  | { kind: 'external'; url: string }
  /** A heading in this document, by id. */
  | { kind: 'anchor'; id: string }
  /** A file in the workspace, relative to its root. */
  | { kind: 'file'; path: string; line?: number }
  | { kind: 'unsupported' };

/**
 * Where a link in the document at `docPath` points.
 *
 * A relative link is relative to the DOCUMENT, not to the workspace:
 * `docs/01-mimari.md` linking `00-urun.md` means `docs/00-urun.md`. A link
 * that climbs out of the workspace is refused rather than guessed at.
 */
export function resolveDocLink(docPath: string, href: string): DocLink {
  const h = href.trim();
  if (h === '') return { kind: 'unsupported' };
  if (/^(https?:|mailto:)/i.test(h)) return { kind: 'external', url: h };
  if (h.startsWith('#')) {
    const id = decodeURIComponentSafe(h.slice(1));
    return id ? { kind: 'anchor', id } : { kind: 'unsupported' };
  }
  // Any other scheme (file:, javascript:, vscode:) is not a place this reader opens.
  if (/^[a-z][a-z0-9+.-]*:/i.test(h)) return { kind: 'unsupported' };

  const [pathPart = '', fragment = ''] = h.split('#', 2);
  const clean = decodeURIComponentSafe(pathPart.split('?', 1)[0] ?? '');
  if (clean === '') return { kind: 'unsupported' };
  const base = clean.startsWith('/') ? [] : docPath.replace(/\\/g, '/').split('/').slice(0, -1);
  const parts = [...base];
  for (const seg of clean.replace(/\\/g, '/').split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (parts.length === 0) return { kind: 'unsupported' };
      parts.pop();
      continue;
    }
    parts.push(seg);
  }
  if (parts.length === 0) return { kind: 'unsupported' };
  const line = /^L(\d+)/.exec(fragment)?.[1];
  return line ? { kind: 'file', path: parts.join('/'), line: Number(line) } : { kind: 'file', path: parts.join('/') };
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * The id a heading is linked by — GitHub's rule, so `#klasör-düzeni` in a doc
 * written for GitHub lands here too: lowercase, punctuation dropped, letters of
 * any script kept, spaces to hyphens.
 */
export function headingSlug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}
