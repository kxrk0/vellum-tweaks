import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The four-edit rule, checked.
 *
 * A channel costs four edits — `ipc-channels.ts`, `main/ipc/<area>.ts`,
 * `preload/index.ts`, `renderer/lib/host.ts` — and CLAUDE.md says of them
 * "All four — type-check won't catch missing ones." It does not: the constant
 * is a string, `ipcMain.handle` takes any string, and the renderer types
 * `window.api` against a hand-written interface that no compiler compares to
 * the bridge. Every missing edit is a runtime-only break.
 *
 * Found the first time this ran, on 367 declared channels:
 *
 *   Verify.PreCommitResponse  the preload invoked it; NO main handler existed,
 *                             so the pre-commit checklist's answer could only
 *                             reject — and main never raised the checklist
 *                             either, so the whole feature was unreachable
 *   Editor.Focus              bridged in preload, declared in host.ts, sent by
 *                             nobody and subscribed to by nobody
 *   Plugins.GetTools          handled in main, never bridged
 *   Recipes.Changed           declared, referenced nowhere
 *   Crash.Reported            declared, referenced nowhere
 *
 * The senders are matched loosely — any mention of the constant in main
 * counts — because a broadcast goes out through `sendIfAlive`, a poller, or a
 * closure, and pinning the call shape would fail on refactors that are not
 * bugs. The INVOKE side is matched strictly on `ipcMain.handle`, because
 * there is exactly one way to answer an invoke and its absence is always a
 * break.
 */

const ROOT = path.resolve(__dirname, '..', '..');
const read = (rel: string): string =>
  fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

/** Source files under `dir`, tests excluded. `.tsx` matters: most of the
 *  renderer is components, and a sweep that only took `.ts` would report the
 *  whole renderer as never calling anything. */
function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir)) {
    const p = path.join(dir, entry);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(p) && !/\.test\.tsx?$/.test(p)) out.push(p);
  }
  return out;
}

/** `Namespace.Member` for every channel constant declared in ipc-channels.ts. */
function declaredChannels(): string[] {
  const out: string[] = [];
  let ns: string | null = null;
  for (const line of read('src/shared/ipc-channels.ts').split('\n')) {
    const nsMatch = /^ {2}([A-Za-z0-9_]+): \{/.exec(line);
    if (nsMatch) ns = nsMatch[1]!;
    const member = /^\s+([A-Za-z0-9_]+):\s*'[^']+'/.exec(line);
    if (member && ns) out.push(`${ns}.${member[1]!}`);
  }
  return out;
}

const mainBlob = walk(path.join(ROOT, 'src/main'))
  .map((f) => fs.readFileSync(f, 'utf8'))
  .join('\n');
const preload = read('src/preload/index.ts');

const namesIn = (blob: string, re: RegExp): Set<string> => {
  const out = new Set<string>();
  for (const m of blob.matchAll(re)) out.add(`${m[1]!}.${m[2]!}`);
  return out;
};

const handled = namesIn(
  mainBlob,
  /ipcMain\.(?:handle|handleOnce|on)\(\s*IPC\.([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)/g
);
const invoked = namesIn(
  preload,
  /ipcRenderer\.(?:invoke|send)\(\s*IPC\.([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)/g
);
const listened = namesIn(
  preload,
  /ipcRenderer\.(?:on|once)\(\s*IPC\.([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)/g
);
const mentionedInMain = new Set(
  [...mainBlob.matchAll(/IPC\.([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)/g)].map(
    (m) => `${m[1]!}.${m[2]!}`
  )
);
const mentionedInPreload = new Set(
  [...preload.matchAll(/IPC\.([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)/g)].map(
    (m) => `${m[1]!}.${m[2]!}`
  )
);

describe('IPC wiring', () => {
  it('declares enough channels that this is worth checking', () => {
    // A guard on the guard: a parser that silently stops matching would make
    // every assertion below pass on an empty set.
    expect(declaredChannels().length).toBeGreaterThan(300);
    expect(handled.size).toBeGreaterThan(200);
  });

  it('answers every channel the preload invokes', () => {
    // An invoke with no handler rejects with Electron's "No handler registered
    // for '<channel>'" — a runtime-only failure on a path type-check calls fine.
    expect([...invoked].filter((c) => !handled.has(c)).sort()).toEqual([]);
  });

  it('sends every channel the preload listens to', () => {
    // A subscription main never broadcasts is a feature that cannot happen:
    // the listener is wired, the component is mounted, and nothing arrives.
    expect([...listened].filter((c) => !mentionedInMain.has(c)).sort()).toEqual([]);
  });

  it('bridges every channel main answers', () => {
    // A handler the preload never reaches is reachable by nothing at all —
    // the renderer's only door to main is window.api.
    expect([...handled].filter((c) => !mentionedInPreload.has(c)).sort()).toEqual([]);
  });

  it('keeps no constant that neither side names', () => {
    const orphans = declaredChannels()
      .filter((c) => !mentionedInMain.has(c) && !mentionedInPreload.has(c))
      .sort();
    expect(orphans).toEqual([]);
  });
});

/**
 * The other half of the same rule, and the half tsc is furthest from.
 *
 * The preload exports `type VellumCodeApi = typeof api`, and the renderer does
 * not use it: it types `window.api` against a hand-written interface of the
 * same name in `lib/host.ts`. Nothing compares the two. A method added to the
 * bridge and forgotten in the interface is invisible to the renderer; one
 * added to the interface and forgotten in the bridge type-checks everywhere
 * and is `undefined` at the call site.
 *
 * Nothing was drifting when this was written — 71 namespaces, member for
 * member. That is the moment to pin it, because the failure is silent and the
 * only person who would ever look is the one who just broke it.
 *
 * One level deep on purpose: namespaces and their members. Going deeper means
 * parsing TypeScript, and the drift this catches is a missing METHOD, not a
 * changed parameter — which tsc does see, once both sides exist.
 */
function membersByNamespace(source: string, openLine: RegExp): Map<string, Set<string>> {
  const lines = source.split('\n');
  const start = lines.findIndex((l) => openLine.test(l));
  expect(start, `declaration head not found: ${openLine}`).toBeGreaterThanOrEqual(0);

  const out = new Map<string, Set<string>>();
  let depth = 0;
  let ns: string | null = null;
  for (let i = start; i < lines.length; i++) {
    const line = lines[i]!;
    const before = depth;
    depth += (line.match(/[{([]/g) ?? []).length - (line.match(/[})\]]/g) ?? []).length;
    if (i > start && before === 1 && depth === 0) break;

    const opensNamespace = /^ {2}([A-Za-z0-9_]+)\s*:\s*\{\s*$/.exec(line);
    if (before === 1 && opensNamespace) {
      ns = opensNamespace[1]!;
      continue;
    }
    if (before === 1 && depth === 1 && /^ {2}\}/.test(line)) {
      ns = null;
      continue;
    }
    if (ns && before === 2) {
      // `name(...)`, `name: (...)`, `name?: (...)` — all three shapes appear.
      const member = /^ {4}([A-Za-z0-9_]+)\s*[(?:]/.exec(line);
      if (member) {
        if (!out.has(ns)) out.set(ns, new Set());
        out.get(ns)!.add(member[1]!);
      }
    }
  }
  return out;
}

const hostApi = membersByNamespace(
  read('src/renderer/src/lib/host.ts'),
  /^export interface VellumCodeApi \{/
);
const bridgeApi = membersByNamespace(
  read('src/preload/index.ts'),
  /^export const api = \{/
);

/** Everything in `a` that `b` has no counterpart for, as `Namespace.member`. */
function notIn(a: Map<string, Set<string>>, b: Map<string, Set<string>>): string[] {
  const out: string[] = [];
  for (const [ns, members] of a) {
    const other = b.get(ns);
    if (!other) {
      out.push(`${ns}.* (whole namespace)`);
      continue;
    }
    for (const m of members) if (!other.has(m)) out.push(`${ns}.${m}`);
  }
  return out.sort();
}

describe('preload bridge vs the renderer interface', () => {
  it('parses both sides into something worth comparing', () => {
    expect(hostApi.size).toBeGreaterThan(50);
    expect(bridgeApi.size).toBeGreaterThan(50);
  });

  it('exposes every method the renderer believes it has', () => {
    // Declared but not bridged: type-checks everywhere, `undefined` at the
    // call site.
    expect(notIn(hostApi, bridgeApi)).toEqual([]);
  });

  it('declares every method it exposes', () => {
    // Bridged but not declared: the capability exists and the renderer cannot
    // reach it without a cast — which is how a shipped feature stays dark.
    expect(notIn(bridgeApi, hostApi)).toEqual([]);
  });
});

/**
 * The last hop, and the one the two checks above cannot see.
 *
 * A broadcast can be sent by main, bridged by the preload, typed in host.ts —
 * every edit of the four-edit rule made — and still reach nobody, because the
 * renderer never subscribes. `Verify.TurnCheck` was exactly that: the project's
 * own typecheck has been running after every file-writing turn, finding the
 * broken build, and broadcasting it into a room with no listener. The one
 * thing separating an agent that hands you working code from one that hands
 * you a claim, invisible at the last hop.
 *
 * Only SUBSCRIPTIONS are checked, not invokes. A one-shot method can be there
 * for a surface that has not been built yet and costs nothing while it waits;
 * a listener nobody registers means a signal main is paying to produce and
 * throwing away every time.
 */
const RENDERER_SRC = path.join(ROOT, 'src/renderer/src');

/**
 * Every identifier the renderer names, as a bag of words.
 *
 * Matched on the MEMBER alone rather than the `<ns>.<member>` pair: a namespace
 * is routinely destructured first (`const api = window.api.context;` then
 * `api.onUsageUpdate(...)`), and a pair-matcher reported every one of those as
 * unheard. Subscription names are distinctive enough that a bare name is
 * evidence, and the tolerable direction to be wrong in is the one that
 * under-reports — the sender-side check above learned that from seventeen
 * false positives.
 */
function rendererIdentifiers(): Set<string> {
  const out = new Set<string>();
  for (const file of walk(RENDERER_SRC)) {
    // `lib/host.ts` is the DECLARATION, not a use of it.
    if (file.endsWith(`${path.sep}host.ts`)) continue;
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/\b[A-Za-z_][A-Za-z0-9_]*/g)) {
      out.add(m[0]);
    }
  }
  return out;
}

/**
 * Broadcasts main pays to produce that nothing on screen receives — named, so
 * the list can be worked down and so a FOURTEENTH does not slip in beside them.
 *
 *   lsp.onMissingServer   `ServerRegistry` says a language server binary is
 *                         absent. That is actionable — "Python here, no
 *                         Pyright, so the agent is editing without
 *                         diagnostics" — and nobody is told.
 *   llmAudit.onRecorded   every outbound request, live. `/pulse` reads the
 *                         audit log for totals; nothing follows the feed.
 *
 * Both were found when this check was written, alongside `verify.onTurnCheck`,
 * which had the project's own typecheck running after every file-writing turn
 * and broadcasting the broken build into a room with no listener.
 */
const KNOWN_DARK_BROADCASTS = ['llmAudit.onRecorded', 'lsp.onMissingServer'];

describe('renderer subscriptions', () => {
  it('listens to every broadcast the bridge forwards', () => {
    const named = rendererIdentifiers();
    const unheard: string[] = [];
    for (const [ns, members] of bridgeApi) {
      for (const m of members) {
        // A subscription by shape: onX / onceX, the only members that exist to
        // receive something main decided to send.
        if (!/^on(ce)?[A-Z]/.test(m)) continue;
        if (!named.has(m)) unheard.push(`${ns}.${m}`);
      }
    }
    // Exact equality, not a subset: a new dark broadcast fails here, and one
    // that gets a listener fails too — so the list shrinks when the debt is
    // paid instead of quietly outliving it.
    expect(unheard.sort()).toEqual(KNOWN_DARK_BROADCASTS);
  });
});
