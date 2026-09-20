import { describe, it, expect, vi } from 'vitest';
import type { ToolContext } from './types';

/**
 * `web_fetch_markdown` promises "clean Markdown" and used to deliver a
 * JavaScript bundle.
 *
 * `htmlToMarkdown` strips TAGS — its last rule is `/<[^>]+>/g` — so
 * `<script>var a=1</script>` lost its two tags and KEPT the JavaScript. That
 * only shows on the fallback path, `article?.content ?? html`, which is taken
 * exactly when the page is hard: a JS-rendered app, a login wall, anything
 * Readability does not recognise. The agent then read up to 32 KB of someone's
 * minified bundle believing it was the article, and `index/pipeline.ts` docs
 * ingestion EMBEDDED the same text, so it came back as semantic search hits
 * long afterwards.
 *
 * The other half is what to say when there is nothing: an empty string read as
 * "this page says nothing", which is the same mistake the search engines' 202
 * challenge produced until a refusal was told apart from an empty web.
 */
vi.mock('../core/net-guard', () => ({
  guardedFetch: vi.fn(),
  assertPublicHttpUrl: vi.fn(),
  BlockedUrlError: class BlockedUrlError extends Error {}
}));

const { guardedFetch } = await import('../core/net-guard');
const { htmlToMarkdown, stripNonTextElements, webFetchMarkdownTool, EmptyPageError } =
  await import('./web-tools');

const mockFetch = vi.mocked(guardedFetch);
const ctx = {} as unknown as ToolContext;

/** The shape of a single-page app before its JavaScript runs. */
const JS_ONLY_PAGE = `<html><head>
<style>.app{color:red;font-size:12px}</style>
</head><body>
<div id="root"></div>
<script>var _0x4a=function(a,b){return a+b};window.__DATA__={user:null,token:"x"};</script>
<noscript>You need to enable JavaScript to run this app.</noscript>
<!-- build 8fa3c2 -->
</body></html>`;

function answerWith(body: string, contentType = 'text/html; charset=utf-8'): void {
  mockFetch.mockResolvedValue({
    ok: true,
    status: 200,
    statusText: 'OK',
    headers: { get: (h: string) => (h.toLowerCase() === 'content-type' ? contentType : null) },
    arrayBuffer: async () => Buffer.from(body, 'utf-8'),
    text: async () => body,
  } as unknown as Response);
}

describe('stripNonTextElements', () => {
  it('drops script and style CONTENT, not just their tags', () => {
    const out = stripNonTextElements(JS_ONLY_PAGE);
    expect(out).not.toContain('_0x4a');
    expect(out).not.toContain('font-size');
    expect(out).not.toContain('__DATA__');
  });

  it('drops noscript, svg, template, iframe and comments too', () => {
    const html =
      '<noscript>enable js</noscript><svg><path d="M0 0"/></svg>' +
      '<template><b>x</b></template><iframe src="ad"></iframe><!-- build 1 -->';
    expect(stripNonTextElements(html).trim()).toBe('');
  });

  it('leaves the page text alone', () => {
    const html = '<p>Keep this.</p><script>drop()</script><p>And this.</p>';
    const out = stripNonTextElements(html);
    expect(out).toContain('Keep this.');
    expect(out).toContain('And this.');
    expect(out).not.toContain('drop()');
  });

  it('a script whose opening tag has attributes is still matched', () => {
    const html = '<script type="application/ld+json" defer>{"@type":"Thing"}</script><p>hi</p>';
    expect(stripNonTextElements(html)).not.toContain('@type');
  });
});

describe('htmlToMarkdown', () => {
  it('turns a real page into its text and nothing else', () => {
    const html =
      '<html><head><style>.x{}</style></head><body>' +
      '<h1>Title</h1><p>Real article text.</p><script>track()</script></body></html>';
    expect(htmlToMarkdown(html)).toBe('# Title\n\nReal article text.');
  });

  it('a shell with no content yields nothing, rather than a bundle', () => {
    expect(htmlToMarkdown(JS_ONLY_PAGE).trim()).toBe('');
  });
});

describe('web_fetch_markdown', () => {
  it('refuses a page with no readable text and names the way round it', async () => {
    answerWith(JS_ONLY_PAGE);
    const res = await webFetchMarkdownTool.execute({ url: 'https://app.example.com' }, ctx);

    expect(res.isError).toBe(true);
    expect(res.content).toMatch(/no readable text/i);
    // The recovery is the browser, and this `ctx` has none — the CLI's case,
    // where that tool is stripped. So the page is DESCRIBED and nothing is
    // suggested. This used to assert `browser_navigate`, which was retired
    // when the browser surface became one `browser` with an `action` enum:
    // the assertion pinned the retired name for as long as the message
    // carried it. `web-tools.test.ts` holds both halves against a real ctx.
    expect(res.content).toMatch(/JavaScript|login|consent/);
    expect(res.content).not.toMatch(/browser_navigate|browser_screenshot/);
    expect(res.content).not.toMatch(/browser/);
    // The old answer: the page's own script, presented as the article.
    expect(res.content).not.toContain('_0x4a');
  });

  it('says what a PDF actually was instead of parsing it as HTML', async () => {
    answerWith('%PDF-1.7 binary junk here', 'application/pdf');
    const res = await webFetchMarkdownTool.execute({ url: 'https://x.test/a.pdf' }, ctx);
    expect(res.isError).toBe(true);
    expect(res.content).toContain('application/pdf');
  });

  it('still returns a real article', async () => {
    answerWith(
      '<html><body><article><h1>Release notes</h1>' +
        '<p>' + 'The thing shipped and here is what changed in it. '.repeat(4) + '</p>' +
        '</article><script>analytics()</script></body></html>'
    );
    const res = await webFetchMarkdownTool.execute({ url: 'https://x.test/notes' }, ctx);
    expect(res.isError).toBeUndefined();
    expect(res.content).toContain('Release notes');
    expect(res.content).not.toContain('analytics()');
  });

  it('a network failure still reads as a network failure', async () => {
    mockFetch.mockRejectedValue(new Error('ECONNREFUSED'));
    const res = await webFetchMarkdownTool.execute({ url: 'https://x.test' }, ctx);
    expect(res.isError).toBe(true);
    expect(res.content).toContain('Network error');
    expect(res.content).not.toContain('browser_navigate');
  });

  it('EmptyPageError is its own type, so callers can tell it from a retryable one', () => {
    expect(new EmptyPageError('x')).toBeInstanceOf(Error);
  });
});
