import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ToolContext } from './types';

/**
 * The search tool has one job it must never get wrong: telling the model the
 * web is empty when the engine actually refused it. DuckDuckGo serves its bot
 * challenge with **HTTP 202**, which `res.ok` accepts, so the block used to
 * parse to zero hits and arrive as "No results found" — and the agent, told
 * there was nothing to find, gave up and guessed a URL (2026-09-10).
 *
 * Every fixture below is the markup those two engines actually served that
 * day, trimmed to the parts the parsers read.
 */

vi.mock('../core/net-guard', () => ({
  guardedFetch: vi.fn(),
  assertPublicHttpUrl: vi.fn(),
  BlockedUrlError: class BlockedUrlError extends Error {}
}));

const { guardedFetch } = await import('../core/net-guard');
const { webSearchTool, webFetchMarkdownTool, parseDdgHtml, parseBraveHtml } = await import(
  './web-tools'
);

const mockFetch = vi.mocked(guardedFetch);
const ctx = {} as unknown as ToolContext;

// --- DuckDuckGo, verbatim shape (protocol-relative redirect href and all) ---
const DDG_HIT = `
<div class="result results_links results_links_deep web-result ">
  <div class="links_main links_deep result__body">
    <h2 class="result__title">
      <a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fgithub.com%2FRawAccelOfficial%2Frawaccel&amp;rut=a8dcff">GitHub - RawAccelOfficial/rawaccel: kernel mode mouse accel</a>
    </h2>
    <a class="result__snippet" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fgithub.com">Raw Accel is a Windows 10 &amp; Windows 11 x86-64 driver which allows for the
      acceleration of mouse input in the raw input stream.</a>
  </div>
</div>`;

const DDG_CHALLENGE_HTML = `
<html><body>
  <div>Unfortunately, bots use DuckDuckGo too. Please complete the following
  challenge to confirm this search was made by a human. Select all squares
  containing a duck: Submit. Images not loading? Please email the following
  code to: error-lite+4458@duckduckgo.com Code: 4458</div>
</body></html>`;

const DDG_EMPTY_HTML = `<html><body><div class="no-results">No results.</div></body></html>`;

// --- Brave, verbatim shape (semantic classes; the svelte-* hashes rotate) ---
const BRAVE_HIT = `
<div class="snippet svelte-jmfu5f" data-pos="1" data-type="web">
  <div class="result-body svelte-1rq4ngz"><div class="result-wrapper svelte-1rq4ngz">
    <div class="result-content svelte-1rq4ngz">
      <a href="https://github.com/RawAccelOfficial/rawaccel" target="_self" class="svelte-14r20fy l1">
        <div class="site-name-wrapper svelte-on1hvy"><div class="site-name-content svelte-on1hvy desktop-small-semibold t-secondary">GitHub</div></div>
        <div class="url-wrapper svelte-on1hvy"><div class="snippet-url desktop-small-regular t-tertiary svelte-on1hvy">github.com › RawAccelOfficial</div></div>
        <div class="title search-snippet-title line-clamp-1 svelte-14r20fy">GitHub - RawAccelOfficial/rawaccel: kernel mode mouse accel</div>
      </a>
      <div class="generic-snippet svelte-1cwdgg3">
        <div class="content desktop-default-regular t-primary line-clamp-dynamic svelte-1cwdgg3">Raw Accel is a Windows 10 &amp; Windows 11 x86-64 driver which allows for the acceleration of mouse input.</div>
      </div>
    </div>
  </div></div>
</div>`;

const BRAVE_EMPTY_HTML = `<html><body><div class="no-results">There are no results for that query.</div></body></html>`;

const html = (body: string, status = 200) =>
  new Response(body, { status, headers: { 'content-type': 'text/html' } });

const run = (query = 'rawaccel') => webSearchTool.execute({ query }, ctx);

beforeEach(() => {
  mockFetch.mockReset();
});

/**
 * A page this fetch cannot read has one recovery, and it has to name a tool
 * that exists.
 *
 * `web_fetch_markdown` throws `EmptyPageError` for a page rendered by
 * JavaScript, and the message said "Try browser_navigate to load it and
 * browser_screenshot to read what renders". Neither tool has existed since the
 * browser surface was consolidated into one `browser` with an `action` enum —
 * that line was the only reference to either name left in `src/main` outside
 * the comments explaining they are gone. So the one way out of a JS-rendered
 * page was two `Unknown tool` answers.
 *
 * And a name that exists is not the same as a tool this session HAS: the CLI
 * strips `browser` entirely, and `ctx.railBrowser` is the signal `browser`
 * itself checks.
 */
describe('the empty-page recovery', () => {
  const emptyPage = () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: { get: (h: string) => (h === 'content-type' ? 'text/html' : null) },
      body: null,
      arrayBuffer: async () =>
        Buffer.from('<html><body><div id="app"></div></body></html>', 'utf-8'),
    } as unknown as Response);
  };

  it('names the browser tool that exists, with the action to use', async () => {
    emptyPage();
    const r = await webFetchMarkdownTool.execute(
      { url: 'https://example.com/app' },
      { railBrowser: { available: () => true } } as unknown as ToolContext
    );

    expect(r.isError).toBe(true);
    expect(r.content, 'names a tool removed with the browser consolidation').not.toMatch(
      /browser_navigate|browser_screenshot/
    );
    expect(r.content).toMatch(/browser/);
    expect(r.content).toMatch(/navigate/);
  });

  it('does not send a session with no browser to one', async () => {
    emptyPage();
    const r = await webFetchMarkdownTool.execute(
      { url: 'https://example.com/app' },
      {} as unknown as ToolContext
    );

    expect(r.isError).toBe(true);
    expect(r.content, 'the CLI has no browser at all').not.toMatch(/browser/);
    // It still says what the page IS, which is the actionable half.
    expect(r.content).toMatch(/JavaScript|login|consent/);
  });
});

describe('the parsers', () => {
  it('reads a DuckDuckGo result, unwrapping the redirect', () => {
    const hits = parseDdgHtml(DDG_HIT, 10);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.url).toBe('https://github.com/RawAccelOfficial/rawaccel');
    expect(hits[0]!.title).toMatch(/^GitHub - RawAccelOfficial/);
    expect(hits[0]!.snippet).toMatch(/Windows 10 & Windows 11 x86-64 driver/);
  });

  it('reads a Brave result off the semantic classes, not the rotating hashes', () => {
    const hits = parseBraveHtml(BRAVE_HIT, 10);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.url).toBe('https://github.com/RawAccelOfficial/rawaccel');
    expect(hits[0]!.title).toMatch(/^GitHub - RawAccelOfficial/);
    expect(hits[0]!.snippet).toMatch(/^Raw Accel is a Windows 10/);
  });

  it('reads nothing out of a challenge page — that is not a result set', () => {
    expect(parseDdgHtml(DDG_CHALLENGE_HTML, 10)).toEqual([]);
    expect(parseBraveHtml(DDG_CHALLENGE_HTML, 10)).toEqual([]);
  });
});

describe('web_search', () => {
  it('answers from DuckDuckGo when it answers', async () => {
    mockFetch.mockResolvedValue(html(DDG_HIT));
    const res = await run();
    expect(res.isError).toBeUndefined();
    expect(res.content).toContain('(via DuckDuckGo)');
    expect(res.content).toContain('github.com/RawAccelOfficial/rawaccel');
  });

  it('a 202 challenge is a refusal, so the next engine answers instead', async () => {
    // The regression. 202 is `ok`, so the old code read the challenge page as
    // an ordinary response with no results and told the model the web was empty.
    mockFetch.mockImplementation(async (url: string) =>
      url.includes('duckduckgo') ? html(DDG_CHALLENGE_HTML, 202) : html(BRAVE_HIT)
    );
    const res = await run();
    expect(res.isError).toBeUndefined();
    expect(res.content).toContain('(via Brave)');
    expect(res.content).not.toContain('No results found');
  });

  it('a 200 challenge page is still a refusal', async () => {
    mockFetch.mockImplementation(async (url: string) =>
      url.includes('duckduckgo') ? html(DDG_CHALLENGE_HTML, 200) : html(BRAVE_HIT)
    );
    const res = await run();
    expect(res.content).toContain('(via Brave)');
  });

  it('an unreadable page is a refusal too — not an empty web', async () => {
    // Engine markup changed, or a block we do not recognise: we did not read a
    // SERP, and "no results" would be a claim we cannot support.
    mockFetch.mockImplementation(async (url: string) =>
      url.includes('duckduckgo') ? html('<html><body>nope</body></html>') : html(BRAVE_HIT)
    );
    const res = await run();
    expect(res.content).toContain('(via Brave)');
  });

  it('says the search is blocked when every engine refuses, and names the way out', async () => {
    mockFetch.mockResolvedValue(html(DDG_CHALLENGE_HTML, 202));
    const res = await run();
    expect(res.isError).toBe(true);
    expect(res.content).toContain('rate limit');
    expect(res.content).toContain('web_fetch_markdown');
    expect(res.content).not.toContain('No results found');
    // No advertising a fix the user cannot reach — there is no Tavily field in
    // Settings, so promising one would be the same lie in a new place.
    expect(res.content).not.toContain('Settings');
  });

  it('a genuine empty answer is still reported as empty', async () => {
    mockFetch.mockImplementation(async (url: string) =>
      url.includes('duckduckgo') ? html(DDG_EMPTY_HTML) : html(BRAVE_EMPTY_HTML)
    );
    const res = await run('zzqqxx nothing matches this');
    expect(res.isError).toBeUndefined();
    expect(res.content).toContain('No results found');
    expect(res.content).not.toContain('rate limit');
  });

  it('require a query', async () => {
    const res = await webSearchTool.execute({ query: '  ' }, ctx);
    expect(res.isError).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
