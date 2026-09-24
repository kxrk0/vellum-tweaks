import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * What the Browser tab's "open in your browser" may hand to the OS.
 *
 * It used to go through `window.open`, whose handler lets only http, https and
 * mailto out. The pages the agent writes are `file://` — so for the most
 * common thing in that tab the button did nothing, and said nothing. A local
 * file is allowed here only when it is a page a browser renders: handing the
 * OS an arbitrary `file://` would run an executable or a script as readily as
 * it opens a page.
 */

const OPENABLE_FILE_EXTS = new Set(['.html', '.htm', '.svg']);

export type ExternalOpen =
  | { kind: 'url'; url: string }
  | { kind: 'file'; path: string }
  | { kind: 'refuse'; reason: string };

export function externalOpenFor(raw: string, exists: (p: string) => boolean): ExternalOpen {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { kind: 'refuse', reason: `"${raw}" is not an address that can be opened.` };
  }
  if (url.protocol === 'http:' || url.protocol === 'https:') return { kind: 'url', url: url.href };
  if (url.protocol === 'file:') {
    let local: string;
    try {
      local = fileURLToPath(url);
    } catch {
      return { kind: 'refuse', reason: `"${raw}" does not name a file on this machine.` };
    }
    if (!OPENABLE_FILE_EXTS.has(path.extname(local).toLowerCase())) {
      return {
        kind: 'refuse',
        reason: `${path.basename(local)} is not a page — only .html, .htm and .svg files open in your browser.`,
      };
    }
    if (!exists(local)) return { kind: 'refuse', reason: `${local} is no longer on disk.` };
    return { kind: 'file', path: local };
  }
  return { kind: 'refuse', reason: `${url.protocol.replace(/:$/, '')} addresses do not open outside the app.` };
}
