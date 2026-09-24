// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { splitFrontmatter, resolveDocLink, headingSlug, isMarkdownPath } from './markdown-doc';

describe('splitFrontmatter', () => {
  it('reads the flat fields a skill file carries, in order', () => {
    const doc = '---\nname: generative_ui\ndescription: "How to render rich widgets"\n---\n\n# Generative UI\n';
    expect(splitFrontmatter(doc)).toEqual({
      frontmatter: {
        kind: 'fields',
        fields: [
          ['name', 'generative_ui'],
          ['description', 'How to render rich widgets'],
        ],
      },
      body: '# Generative UI\n',
    });
  });

  it('keeps a literal block, folds a folded one, and joins a list', () => {
    const doc = '---\nnotes: |\n  line one\n  line two\nsummary: >\n  one\n  sentence\ntools:\n  - read_file\n  - "search_files"\n---\nbody';
    const out = splitFrontmatter(doc);
    expect(out.frontmatter).toEqual({
      kind: 'fields',
      fields: [
        ['notes', 'line one\nline two'],
        ['summary', 'one sentence'],
        ['tools', 'read_file, search_files'],
      ],
    });
    expect(out.body).toBe('body');
  });

  it('shows a shape it does not model verbatim instead of misreading it', () => {
    const doc = '---\nmeta:\n  author: mira\n  year: 2026\n---\nbody';
    expect(splitFrontmatter(doc).frontmatter).toEqual({ kind: 'raw', text: 'meta:\n  author: mira\n  year: 2026' });
  });

  it('is not frontmatter without a closing fence, or when the fence is not the first line', () => {
    expect(splitFrontmatter('---\nname: x\n\n# Title').frontmatter).toEqual({ kind: 'none' });
    expect(splitFrontmatter('# Title\n---\nname: x\n---').frontmatter).toEqual({ kind: 'none' });
  });

  it('reads a Windows checkout the same as a Unix one', () => {
    const out = splitFrontmatter('---\r\nname: x\r\n---\r\n# T\r\n');
    expect(out.frontmatter).toEqual({ kind: 'fields', fields: [['name', 'x']] });
    expect(out.body).toBe('# T\n');
  });

  it('leaves a file with no frontmatter whole', () => {
    expect(splitFrontmatter('# 01 — Mimari\n\ntext')).toEqual({ frontmatter: { kind: 'none' }, body: '# 01 — Mimari\n\ntext' });
  });
});

describe('resolveDocLink', () => {
  it("resolves a relative link against the file's own folder, not the workspace root", () => {
    expect(resolveDocLink('docs/01-mimari.md', '00-urun.md')).toEqual({ kind: 'file', path: 'docs/00-urun.md' });
    expect(resolveDocLink('docs/01-mimari.md', './img/../02-akis.md')).toEqual({ kind: 'file', path: 'docs/02-akis.md' });
    expect(resolveDocLink('docs/01-mimari.md', '../src/app/page.tsx#L19')).toEqual({ kind: 'file', path: 'src/app/page.tsx', line: 19 });
  });

  it('reads a leading slash as the workspace root', () => {
    expect(resolveDocLink('docs/a/b.md', '/README.md')).toEqual({ kind: 'file', path: 'README.md' });
  });

  it('refuses a link that climbs out of the workspace', () => {
    expect(resolveDocLink('README.md', '../secrets.md')).toEqual({ kind: 'unsupported' });
  });

  it('sends web and mail links out, and keeps other schemes in', () => {
    expect(resolveDocLink('README.md', 'https://nextjs.org/docs')).toEqual({ kind: 'external', url: 'https://nextjs.org/docs' });
    expect(resolveDocLink('README.md', 'mailto:ops@example.com')).toEqual({ kind: 'external', url: 'mailto:ops@example.com' });
    expect(resolveDocLink('README.md', 'javascript:alert(1)')).toEqual({ kind: 'unsupported' });
    expect(resolveDocLink('README.md', 'file:///etc/passwd')).toEqual({ kind: 'unsupported' });
  });

  it('names an anchor to a heading in the same file, decoded', () => {
    expect(resolveDocLink('README.md', '#klas%C3%B6r-d%C3%BCzeni')).toEqual({ kind: 'anchor', id: 'klasör-düzeni' });
  });
});

describe('headingSlug', () => {
  it('follows GitHub: lowercase, punctuation out, any script in', () => {
    expect(headingSlug('Klasör düzeni')).toBe('klasör-düzeni');
    expect(headingSlug("Next 16'da eğitim verisinden sapan noktalar")).toBe('next-16da-eğitim-verisinden-sapan-noktalar');
    expect(headingSlug('01 — Mimari')).toBe('01--mimari');
  });
});

describe('isMarkdownPath', () => {
  it('opens .md and .markdown in preview, and not .mdx', () => {
    expect(isMarkdownPath('docs/00-urun.md')).toBe(true);
    expect(isMarkdownPath('README.MARKDOWN')).toBe(true);
    expect(isMarkdownPath('page.mdx')).toBe(false);
    expect(isMarkdownPath('notes.md.bak')).toBe(false);
  });
});
