import { JSDOM } from 'jsdom';
import { Readability } from '@mozilla/readability';
import { guardedFetch } from '../core/net-guard';
import type { Tool, ToolContext, ToolResult } from './types';

const ONE_MB = 1_048_576;
const THIRTY_TWO_KB = 32_768;

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function truncateBody(body: string, limit: number): string {
  if (body.length <= limit) return body;
  return body.slice(0, limit) + '\n[truncated]';
}

async function fetchWithTimeout(
  url: string,
  opts: RequestInit & { timeoutMs?: number }
): Promise<Response> {
  const { timeoutMs = 30_000, ...fetchOpts } = opts;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    // guardedFetch enforces the SSRF policy (public http/https only, no
    // loopback/private/link-local/metadata hosts) on the URL and every
    // redirect hop before any request leaves the machine.
    return await guardedFetch(url, { ...fetchOpts, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function drainBody(res: Response): Promise<string> {
  const buf = await res.arrayBuffer();
  const raw = Buffer.from(buf);
  return raw.length > ONE_MB
    ? raw.slice(0, ONE_MB).toString('utf-8') + '\n[truncated]'
    : raw.toString('utf-8');
}

// ---------------------------------------------------------------------------
// web_search (DuckDuckGo HTML — no API key)
// ---------------------------------------------------------------------------

interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

/**
 * An engine that could not be READ — distinct from an engine that answered
 * with nothing. The model acts on the difference: "the web has nothing" means
 * answer from what you have, "we were refused" means try something else. A
 * tool that reports the first when the second happened stops the agent dead
 * and calls it a finding.
 */
class SearchRefusedError extends Error {
  constructor(
    readonly engine: string,
    readonly detail: string
  ) {
    super(`${engine} could not be read (${detail})`);
    this.name = 'SearchRefusedError';
  }
}

/**
 * DuckDuckGo answers a client it has had enough of with **HTTP 202** and a
 * CAPTCHA page ("Select all squares containing a duck", code `error-lite+…`).
 * `res.ok` is true for 202, so the block sailed through the status check,
 * parsed to zero hits, and reached the model as "No results found". Measured
 * 2026-09-10: of six identical requests, one answered and five were challenge
 * pages — and the agent, told the web was empty, gave up and guessed a URL.
 * `lite.duckduckgo.com` serves the same challenge, so there is no second door.
 */
const DDG_CHALLENGE = /complete the following challenge|bots use DuckDuckGo|error-lite\+/i;
/** The results container, and the "nothing matched" marker. One of the two has
 *  to be on the page, or we did not read a search page at all — and saying
 *  "no results" about a page we could not read is the lie this guards. */
const DDG_RESULTS = /result__a/;
const DDG_EMPTY = /class="no-results"|No results\./i;

/** DuckDuckGo HTML endpoint wraps result URLs in a redirect of the form
 *  /l/?uddg=<encoded>&rut=…. Unwrap it back to the raw URL. */
function unwrapDdgUrl(href: string): string {
  if (!href) return '';
  try {
    // Some hrefs are protocol-relative (//duckduckgo.com/l/?uddg=…); upgrade.
    const abs = href.startsWith('//') ? `https:${href}` : href;
    const u = new URL(abs, 'https://duckduckgo.com');
    if (u.hostname.endsWith('duckduckgo.com') && u.pathname === '/l/') {
      const target = u.searchParams.get('uddg');
      if (target) return decodeURIComponent(target);
    }
    return abs;
  } catch {
    return href;
  }
}

export function parseDdgHtml(html: string, limit: number): SearchHit[] {
  const dom = new JSDOM(html);
  const doc = dom.window.document;
  const out: SearchHit[] = [];
  const blocks = doc.querySelectorAll('div.result.results_links');
  blocks.forEach((el) => {
    if (out.length >= limit) return;
    const a = el.querySelector<HTMLAnchorElement>('a.result__a');
    const snip = el.querySelector('.result__snippet');
    if (!a) return;
    const title = (a.textContent ?? '').trim();
    const url = unwrapDdgUrl(a.getAttribute('href') ?? '');
    const snippet = ((snip?.textContent ?? '') as string).trim().replace(/\s+/g, ' ');
    if (title && url) out.push({ title, url, snippet });
  });
  return out;
}

interface TavilyResult {
  title?: string;
  url?: string;
  content?: string;
}

async function searchTavily(
  apiKey: string,
  query: string,
  maxResults: number
): Promise<SearchHit[]> {
  const res = await fetchWithTimeout('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_key: apiKey,
      query,
      max_results: maxResults,
      search_depth: 'basic'
    }),
    timeoutMs: 30_000
  });
  if (!res.ok) {
    throw new Error(`Tavily returned ${res.status} ${res.statusText}`);
  }
  const data = (await res.json()) as { results?: TavilyResult[] };
  return (data.results ?? [])
    .slice(0, maxResults)
    .map((r) => ({
      title: (r.title ?? '').trim(),
      url: (r.url ?? '').trim(),
      snippet: (r.content ?? '').trim().replace(/\s+/g, ' ')
    }))
    .filter((h) => h.title && h.url);
}

async function searchDuckDuckGo(query: string, maxResults: number): Promise<SearchHit[]> {
  const res = await fetchWithTimeout(
    `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`,
    {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; VellumSearch/1.0)',
        Accept: 'text/html,application/xhtml+xml'
      },
      timeoutMs: 30_000
    }
  );
  // Read the body before judging the status: the body is what says why.
  const html = await drainBody(res);
  if (res.status === 202 || DDG_CHALLENGE.test(html)) {
    throw new SearchRefusedError('DuckDuckGo', 'bot challenge page (HTTP 202)');
  }
  if (!res.ok) {
    throw new SearchRefusedError('DuckDuckGo', `HTTP ${res.status} ${res.statusText}`);
  }
  if (!DDG_RESULTS.test(html) && !DDG_EMPTY.test(html)) {
    throw new SearchRefusedError('DuckDuckGo', 'no results section in the page');
  }
  return parseDdgHtml(html, maxResults);
}

// ---------------------------------------------------------------------------
// Brave Search (keyless HTML — the fallback when DuckDuckGo pushes back)
// ---------------------------------------------------------------------------

/** Brave answers a plain GET with a full SERP and no challenge, and answered
 *  five identical requests in a row when DuckDuckGo was refusing all of them
 *  (measured 2026-09-10). It wants a browser UA; a bot string is what it
 *  filters on. */
const BRAVE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const BRAVE_RESULTS = /data-type="web"/;
const BRAVE_EMPTY = /There are no results for|class="no-results"/i;

/**
 * Brave's SERP is a Svelte app: every wrapper carries a per-deploy hash
 * (`snippet svelte-jmfu5f`) that changes on each release. Only the semantic
 * names are read — `div.snippet[data-type="web"]` for a result, `.title` for
 * its heading, `.content` for the description.
 */
export function parseBraveHtml(html: string, limit: number): SearchHit[] {
  const dom = new JSDOM(html);
  const doc = dom.window.document;
  const out: SearchHit[] = [];
  doc.querySelectorAll('div.snippet[data-type="web"]').forEach((el) => {
    if (out.length >= limit) return;
    const a = el.querySelector<HTMLAnchorElement>('a[href^="http"]');
    if (!a) return;
    const url = a.getAttribute('href') ?? '';
    const title = (el.querySelector('.title')?.textContent ?? a.textContent ?? '').trim();
    const snippet = (el.querySelector('.content')?.textContent ?? '').trim().replace(/\s+/g, ' ');
    if (title && url) out.push({ title, url, snippet });
  });
  return out;
}

async function searchBrave(query: string, maxResults: number): Promise<SearchHit[]> {
  const res = await fetchWithTimeout(
    `https://search.brave.com/search?q=${encodeURIComponent(query)}`,
    {
      method: 'GET',
      headers: { 'User-Agent': BRAVE_UA, Accept: 'text/html,application/xhtml+xml' },
      timeoutMs: 30_000
    }
  );
  const html = await drainBody(res);
  if (!res.ok) throw new SearchRefusedError('Brave', `HTTP ${res.status} ${res.statusText}`);
  if (!BRAVE_RESULTS.test(html) && !BRAVE_EMPTY.test(html)) {
    throw new SearchRefusedError('Brave', 'no results section in the page');
  }
  return parseBraveHtml(html, maxResults);
}

export const webSearchTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'web_search',
    description:
      'Search the web and return ranked results with title, URL, and snippet. DuckDuckGo first, then Brave. Both are keyless scrapes that rate-limit by IP, so a search can come back REFUSED rather than empty and the error says which — a refusal is not a finding.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query.' },
        maxResults: {
          type: 'number',
          description: 'Maximum number of results (default 10, max 20).'
        }
      },
      required: ['query']
    }
  },
  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    const query = (input['query'] as string | undefined)?.trim();
    const maxResults = Math.min((input['maxResults'] as number | undefined) ?? 10, 20);
    if (!query) {
      // The message, not the kind: a malformed call is a fault here, the way
      // `sessions` and `update_plan` treat theirs. What it said before was
      // 'Query is required.' — four words that name neither the tool nor what
      // a query looks like, while its neighbour `search_code` does both.
      return {
        content: 'web_search needs a query — the words you would type into a search box.',
        isError: true,
      };
    }

    const tavilyKey = (await ctx.secrets?.getKey('tavily')) ?? null;

    // Engines in the order we trust them: the keyed API first, then the two
    // keyless scrapes. A refusal moves to the next engine; only when NOTHING
    // could be read does the model hear about it — and then it hears the
    // truth, with the way round it.
    const engines: Array<{ name: string; run: () => Promise<SearchHit[]> }> = [];
    if (tavilyKey) {
      engines.push({ name: 'Tavily', run: () => searchTavily(tavilyKey, query, maxResults) });
    }
    engines.push({ name: 'DuckDuckGo', run: () => searchDuckDuckGo(query, maxResults) });
    engines.push({ name: 'Brave', run: () => searchBrave(query, maxResults) });

    const refused: string[] = [];
    let answeredBy: string | undefined;
    let hits: SearchHit[] = [];

    for (const engine of engines) {
      try {
        const found = await engine.run();
        answeredBy = engine.name;
        if (found.length > 0) {
          hits = found;
          break;
        }
      } catch (err) {
        refused.push(`${engine.name} — ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (hits.length === 0 && answeredBy === undefined) {
      // Every engine pushed back. A dead end without a recovery costs the model
      // a whole turn, so this one says what happened AND what to do instead.
      // It deliberately does not advertise a fix the user cannot reach: the
      // Tavily branch above is wired to the secret store, but nothing in the
      // app can set that secret yet.
      return {
        content:
          `Web search is unavailable right now: ${refused.join('; ')}. ` +
          'This is a per-IP rate limit on the search engines, NOT an empty result — do not conclude that nothing exists. ' +
          'Work around it with web_fetch_markdown on a URL you already know, or tell the user plainly that the search is blocked.',
        isError: true
      };
    }

    if (hits.length === 0) {
      return { content: `No results found for "${query}" (via ${answeredBy}).` };
    }

    const formatted = hits
      .map((h, i) => `${i + 1}. ${h.title}\n   ${h.url}\n   ${h.snippet}`)
      .join('\n\n');
    return {
      content: `Search results for "${query}" (via ${answeredBy}):\n\n${formatted}`,
      display: { kind: 'web-search', hits, engine: answeredBy }
    };
  }
};

// ---------------------------------------------------------------------------
// web_fetch_markdown
// ---------------------------------------------------------------------------

/** Minimal HTML-to-Markdown pass that handles headings, paragraphs, links, lists, code. */
/**
 * Elements whose CONTENT is not page text.
 *
 * The tag stripper below removes TAGS, so `<script>var a=1</script>` used to
 * lose its two tags and keep the JavaScript — which is how a page Readability
 * could not parse came back as "clean Markdown" made of minified script and
 * CSS. That is the fallback path, which is taken exactly when the page is hard:
 * a JS-rendered app, a login wall, anything Readability does not recognise.
 * The agent then read 32 KB of someone's bundle believing it was the article,
 * and the docs ingestion in `index/pipeline.ts` EMBEDDED it, so it came back
 * as semantic search hits afterwards.
 *
 * Regex on HTML, like the rest of this function: a `<script>` may not contain
 * an unescaped `</script>`, so stopping at the first one is correct.
 */
const NON_TEXT_ELEMENTS = ['script', 'style', 'noscript', 'template', 'svg', 'iframe'];

export function stripNonTextElements(html: string): string {
  let out = html.replace(/<!--[\s\S]*?-->/g, '');
  for (const tag of NON_TEXT_ELEMENTS) {
    out = out.replace(
      new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi'),
      ''
    );
  }
  return out;
}

export function htmlToMarkdown(html: string): string {
  return stripNonTextElements(html)
    // Headings
    .replace(/<h1[^>]*>(.*?)<\/h1>/gis, '\n# $1\n')
    .replace(/<h2[^>]*>(.*?)<\/h2>/gis, '\n## $1\n')
    .replace(/<h3[^>]*>(.*?)<\/h3>/gis, '\n### $1\n')
    .replace(/<h4[^>]*>(.*?)<\/h4>/gis, '\n#### $1\n')
    .replace(/<h5[^>]*>(.*?)<\/h5>/gis, '\n##### $1\n')
    .replace(/<h6[^>]*>(.*?)<\/h6>/gis, '\n###### $1\n')
    // Code blocks
    .replace(/<pre[^>]*><code[^>]*>(.*?)<\/code><\/pre>/gis, '\n```\n$1\n```\n')
    .replace(/<code[^>]*>(.*?)<\/code>/gis, '`$1`')
    // Links
    .replace(/<a[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/gis, '[$2]($1)')
    // Bold / italic
    .replace(/<strong[^>]*>(.*?)<\/strong>/gis, '**$1**')
    .replace(/<em[^>]*>(.*?)<\/em>/gis, '*$1*')
    // List items
    .replace(/<li[^>]*>(.*?)<\/li>/gis, '\n- $1')
    // Paragraphs / line breaks
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<p[^>]*>(.*?)<\/p>/gis, '\n\n$1\n\n')
    // Strip remaining tags
    .replace(/<[^>]+>/g, '')
    // Decode common HTML entities
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    // Collapse excessive blank lines
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Shared helper — fetch a URL and return its main content as Markdown text.
 * Used by both the `web_fetch_markdown` agent tool and the `web:fetch` IPC
 * handler that backs the @web mention in ChatInput.
 *
 * Returns a string on success. Throws on network error or non-2xx response.
 */
/** Content types this cannot read as an article, whatever it does to them. */
const UNREADABLE_TYPE = /^(image|audio|video|font)\/|^application\/(pdf|zip|x-|octet-stream)/i;

/** Below this much text, the page did not yield an article. A cookie banner
 *  and a nav bar clear 40 characters; an empty `<div id="root">` does not. */
const MIN_ARTICLE_CHARS = 40;

/** The page was reached and read, and there was no article in it. Separate
 *  from a network error because the recovery is different — one is retryable,
 *  the other needs a different tool. */
export class EmptyPageError extends Error {}

export async function fetchUrlAsMarkdown(url: string): Promise<string> {
  const res = await fetchWithTimeout(url, {
    method: 'GET',
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; VellumFetcher/1.0)' },
    timeoutMs: 30_000
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText}`);
  }

  // Parsing a PDF or an image as HTML produces confident nonsense. Say what it
  // actually was instead.
  const type = res.headers.get('content-type') ?? '';
  if (UNREADABLE_TYPE.test(type)) {
    throw new EmptyPageError(
      `${url} is ${type.split(';')[0]}, not a web page — there is no article to extract.`
    );
  }

  const html = await drainBody(res);

  const dom = new JSDOM(html, { url });
  const reader = new Readability(dom.window.document);
  const article = reader.parse();

  const source = article?.content ?? html;
  const title = article?.title ? `# ${article.title}\n\n` : '';
  const body = htmlToMarkdown(source);

  // An empty answer read as "this page says nothing", and the model acted on
  // that — the same mistake the search engines' 202 challenge produced until
  // a refusal was told apart from an empty web.
  if (body.replace(/\s+/g, '').length < MIN_ARTICLE_CHARS) {
    throw new EmptyPageError(
      `${url} returned no readable text. It is most likely rendered by JavaScript, ` +
        `or behind a login or consent wall.`
    );
  }

  return title + body;
}

export const webFetchMarkdownTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'web_fetch_markdown',
    description:
      'Fetch a URL, extract the main article content via Readability, and return clean Markdown (capped at 32 KB).',
    input_schema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Fully-qualified URL to fetch.' }
      },
      required: ['url']
    }
  },
  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    const url = input['url'] as string;

    let markdown: string;
    try {
      markdown = await fetchUrlAsMarkdown(url);
    } catch (err) {
      // A page with nothing in it is not a network failure, and the way out is
      // a different tool rather than a retry: this app drives a real browser,
      // which runs the JavaScript this fetch cannot.
      if (err instanceof EmptyPageError) {
        // The recovery has to name a tool that exists AND one this session
        // has. It said `browser_navigate` and `browser_screenshot`, neither of
        // which has existed since the browser surface became one `browser`
        // with an `action` enum — the only reference to either name left in
        // main outside the comments recording their removal. `ctx.railBrowser`
        // is the same signal `browser` checks, and the CLI strips that tool
        // entirely, so a host without one is told what the page is and not
        // sent anywhere.
        const viaBrowser = ctx.railBrowser?.available()
          ? `\n\nThe browser tool renders it: browser with action "navigate" to load the url, ` +
            `then action "read" or "screenshot" to see what it produced.`
          : '';
        return {
          content: `${err.message}${viaBrowser}`,
          isError: true,
        };
      }
      return { content: `Network error: ${err instanceof Error ? err.message : String(err)}`, isError: true };
    }

    return { content: truncateBody(markdown, THIRTY_TWO_KB) };
  }
};
