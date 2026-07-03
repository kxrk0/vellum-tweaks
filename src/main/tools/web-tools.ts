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

function formatResponse(res: Response, body: string): string {
  const ct = res.headers.get('content-type') ?? 'unknown';
  return `${res.status} ${res.statusText}\nContent-Type: ${ct}\n\n${body}`;
}

// ---------------------------------------------------------------------------
// fetch_url
// ---------------------------------------------------------------------------

export const fetchUrlTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'fetch_url',
    description:
      'Fetch a URL via HTTP GET and return the raw response body (capped at 1 MB).',
    input_schema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Fully-qualified URL to fetch.' },
        headers: {
          type: 'object',
          additionalProperties: { type: 'string' },
          description: 'Optional request headers.'
        },
        timeoutMs: {
          type: 'number',
          description: 'Request timeout in milliseconds (default 30 000).'
        }
      },
      required: ['url']
    }
  },
  async execute(input: Record<string, unknown>, _ctx: ToolContext): Promise<ToolResult> {
    const url = input['url'] as string;
    const headers = (input['headers'] as Record<string, string> | undefined) ?? {};
    const timeoutMs = (input['timeoutMs'] as number | undefined) ?? 30_000;

    let res: Response;
    try {
      res = await fetchWithTimeout(url, { method: 'GET', headers, timeoutMs });
    } catch (err) {
      return { content: `Network error: ${err instanceof Error ? err.message : String(err)}`, isError: true };
    }

    const body = await drainBody(res);
    return { content: formatResponse(res, body) };
  }
};

// ---------------------------------------------------------------------------
// post_url
// ---------------------------------------------------------------------------

export const postUrlTool: Tool = {
  capability: 'execute',
  destructive: false,
  definition: {
    name: 'post_url',
    description: 'Send an HTTP POST request and return the response body (capped at 1 MB).',
    input_schema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Fully-qualified URL to POST to.' },
        body: { description: 'Request body — object (sent as JSON) or string.' },
        headers: {
          type: 'object',
          additionalProperties: { type: 'string' },
          description: 'Optional request headers.'
        },
        contentType: {
          type: 'string',
          description: 'Content-Type override (default: application/json).'
        },
        timeoutMs: {
          type: 'number',
          description: 'Request timeout in milliseconds (default 30 000).'
        }
      },
      required: ['url', 'body']
    }
  },
  async execute(input: Record<string, unknown>, _ctx: ToolContext): Promise<ToolResult> {
    const url = input['url'] as string;
    const rawBody = input['body'];
    const extraHeaders = (input['headers'] as Record<string, string> | undefined) ?? {};
    const contentType =
      (input['contentType'] as string | undefined) ?? 'application/json';
    const timeoutMs = (input['timeoutMs'] as number | undefined) ?? 30_000;

    const serialised =
      typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody);

    let res: Response;
    try {
      res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: { 'Content-Type': contentType, ...extraHeaders },
        body: serialised,
        timeoutMs
      });
    } catch (err) {
      return { content: `Network error: ${err instanceof Error ? err.message : String(err)}`, isError: true };
    }

    const body = await drainBody(res);
    return { content: formatResponse(res, body) };
  }
};

// ---------------------------------------------------------------------------
// web_search (DuckDuckGo HTML — no API key)
// ---------------------------------------------------------------------------

interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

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

function parseDdgHtml(html: string, limit: number): SearchHit[] {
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
  if (!res.ok) {
    throw new Error(`DuckDuckGo returned ${res.status} ${res.statusText}`);
  }
  const html = await drainBody(res);
  return parseDdgHtml(html, maxResults);
}

export const webSearchTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'web_search',
    description:
      'Search the web and return ranked results with title, URL, and snippet. Uses the Tavily API when a key is set in Settings → Web Tools, otherwise falls back to DuckDuckGo HTML (no key required).',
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
      return { content: 'Query is required.', isError: true };
    }

    const tavilyKey = (await ctx.secrets?.getKey('tavily')) ?? null;
    let hits: SearchHit[];
    let engine: string;
    try {
      if (tavilyKey) {
        engine = 'Tavily';
        hits = await searchTavily(tavilyKey, query, maxResults);
      } else {
        engine = 'DuckDuckGo';
        hits = await searchDuckDuckGo(query, maxResults);
      }
    } catch (err) {
      // Tavily failure (bad key, quota) shouldn't kill the search — retry on DDG.
      if (tavilyKey) {
        try {
          engine = 'DuckDuckGo';
          hits = await searchDuckDuckGo(query, maxResults);
        } catch (fallbackErr) {
          return {
            content: `Search failed: ${fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr)}`,
            isError: true
          };
        }
      } else {
        return {
          content: `Search failed: ${err instanceof Error ? err.message : String(err)}`,
          isError: true
        };
      }
    }

    if (hits.length === 0) {
      return { content: `No results found for "${query}" (via ${engine}).` };
    }

    const formatted = hits
      .map((h, i) => `${i + 1}. ${h.title}\n   ${h.url}\n   ${h.snippet}`)
      .join('\n\n');
    return {
      content: `Search results for "${query}" (via ${engine}):\n\n${formatted}`,
      display: { kind: 'web-search', hits, engine }
    };
  }
};

// ---------------------------------------------------------------------------
// web_fetch_markdown
// ---------------------------------------------------------------------------

/** Minimal HTML-to-Markdown pass that handles headings, paragraphs, links, lists, code. */
export function htmlToMarkdown(html: string): string {
  return html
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
export async function fetchUrlAsMarkdown(url: string): Promise<string> {
  const res = await fetchWithTimeout(url, {
    method: 'GET',
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; VellumFetcher/1.0)' },
    timeoutMs: 30_000
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText}`);
  }

  const html = await drainBody(res);

  const dom = new JSDOM(html, { url });
  const reader = new Readability(dom.window.document);
  const article = reader.parse();

  const source = article?.content ?? html;
  const title = article?.title ? `# ${article.title}\n\n` : '';
  return title + htmlToMarkdown(source);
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
  async execute(input: Record<string, unknown>, _ctx: ToolContext): Promise<ToolResult> {
    const url = input['url'] as string;

    let markdown: string;
    try {
      markdown = await fetchUrlAsMarkdown(url);
    } catch (err) {
      return { content: `Network error: ${err instanceof Error ? err.message : String(err)}`, isError: true };
    }

    return { content: truncateBody(markdown, THIRTY_TWO_KB) };
  }
};

// ---------------------------------------------------------------------------
// check_url_status
// ---------------------------------------------------------------------------

export const checkUrlStatusTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'check_url_status',
    description: 'Send a HEAD request to a URL and return the HTTP status code and response headers.',
    input_schema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Fully-qualified URL to check.' }
      },
      required: ['url']
    }
  },
  async execute(input: Record<string, unknown>, _ctx: ToolContext): Promise<ToolResult> {
    const url = input['url'] as string;

    let res: Response;
    try {
      res = await fetchWithTimeout(url, { method: 'HEAD', timeoutMs: 15_000 });
    } catch (err) {
      return { content: `Network error: ${err instanceof Error ? err.message : String(err)}`, isError: true };
    }

    const headers: string[] = [];
    res.headers.forEach((value, name) => {
      headers.push(`${name}: ${value}`);
    });

    return {
      content: `${res.status} ${res.statusText}\n\n${headers.join('\n')}`
    };
  }
};
