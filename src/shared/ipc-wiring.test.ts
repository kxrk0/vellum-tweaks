import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { stripComments } from './strip-comments';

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
 * Comments and string literals, gone.
 *
 * A method name inside a comment is not a caller, and neither is one inside a
 * toast message — but a bag of words counts both. Template literals keep their
 * `${...}` bodies, which is where a real call can hide.
 */
function stripCommentsAndStrings(src: string): string {
  // The comment half is shared: written here as a regex pair it opened a
  // block comment on any `/*` inside a line comment or a string, and ate to
  // the next `*/`. The `(^|[^:])` guard in front of `//` was an attempt at
  // the same class of bug from the URL side; a scanner that knows what it is
  // inside of needs neither.
  return stripComments(src)
    .replace(/'(?:\\.|[^'\\\n])*'/g, "''")
    .replace(/"(?:\\.|[^"\\\n])*"/g, '""');
}

/**
 * Which namespace's method is actually being called, as `<ns>.<member>`.
 *
 * This used to be a bag of every identifier in the renderer, matched on the
 * MEMBER alone. That bag is full of English: `list`, `get`, `save`, `run`,
 * `close`, `search` all appear in a hundred unrelated places, so a bridge
 * method with one of those names was vouched for by a variable, a prop or a
 * comment and could never be reported. The guard's own docstring says a
 * method added without a caller "fails here, in the same diff that added it";
 * for a common-word name it did not. Discarding the namespace made it worse
 * still: one `onChanged` prop on a React component vouched for every
 * `onChanged` on the bridge.
 *
 * So the namespace is kept, and the three shapes a call actually takes are
 * resolved: `window.api.git.blameLine(...)` directly, `const g = window.api.git`
 * then `g.blameLine(...)`, and `const { blameLine } = window.api.git`. Anything
 * else — a bracket lookup, a namespace passed as an argument — is not matched,
 * so the file keeps a guard on its own guard below.
 */
function rendererApiCalls(): Set<string> {
  const namespaces = new Set(bridgeApi.keys());
  const out = new Set<string>();
  const add = (ns: string, member: string): void => {
    if (namespaces.has(ns)) out.add(`${ns}.${member}`);
  };

  for (const file of walk(RENDERER_SRC)) {
    // The i18n tables are prose keyed by string; `host.ts` is the DECLARATION
    // of the bridge, and its own interface block is not a call of it.
    if (file.includes(`${path.sep}i18n${path.sep}`)) continue;
    let src = fs.readFileSync(file, 'utf8');
    if (file.endsWith(`${path.sep}host.ts`)) {
      const at = src.indexOf('export interface VellumCodeApi {');
      if (at >= 0) {
        let depth = 0;
        for (let i = src.indexOf('{', at); i < src.length; i++) {
          if (src[i] === '{') depth++;
          else if (src[i] === '}' && --depth === 0) {
            src = src.slice(0, at) + src.slice(i + 1);
            break;
          }
        }
      }
    }
    src = stripCommentsAndStrings(src);

    // Every dotted chain, whole — `window.api.chat.onAgentEvent` — then each
    // adjacent pair in it. Matching `.<ns>.<member>` directly consumed the
    // chain two segments at a time and lost the pair that mattered.
    const chains = [...src.matchAll(/[A-Za-z0-9_$]+(?:\s*\??\.\s*[A-Za-z0-9_$]+)+/g)].map((m) =>
      m[0].split(/\s*\??\.\s*/)
    );
    for (const parts of chains) {
      for (let i = 0; i + 1 < parts.length; i++) add(parts[i]!, parts[i + 1]!);
    }
    // `const { a, b } = window.api.ns` — destructured members.
    for (const m of src.matchAll(
      /(?:const|let|var)\s*\{([^}]*)\}\s*=\s*[^;\n]*?\bapi\s*\??\.\s*([A-Za-z0-9_]+)/g
    )) {
      for (const raw of m[1]!.split(',')) {
        const name = raw.split(':')[0]!.trim();
        if (name) add(m[2]!, name);
      }
    }
    // `const g = window.api.ns` — then every `g.member` in the same file.
    const aliases = new Map<string, string>();
    for (const m of src.matchAll(
      /(?:const|let|var)\s+([A-Za-z0-9_]+)\s*=\s*[^;\n]*?\bapi\s*\??\.\s*([A-Za-z0-9_]+)\s*[;\n,)]/g
    )) {
      if (namespaces.has(m[2]!)) aliases.set(m[1]!, m[2]!);
    }
    if (aliases.size > 0) {
      for (const parts of chains) {
        for (let i = 0; i + 1 < parts.length; i++) {
          const ns = aliases.get(parts[i]!);
          if (ns) add(ns, parts[i + 1]!);
        }
      }
    }
  }
  return out;
}

/** The old bag of words, over the files the resolver reads — kept only to
 *  prove the resolver is stricter than the bag it replaced. */
function rendererIdentifiers(): Set<string> {
  const out = new Set<string>();
  for (const file of walk(RENDERER_SRC)) {
    if (file.includes(`${path.sep}i18n${path.sep}`)) continue;
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/\b[A-Za-z_][A-Za-z0-9_]*/g)) {
      out.add(m[0]);
    }
  }
  return out;
}

/**
 * Broadcasts main pays to produce that nothing on screen receives — named, so
 * the list can be worked down and so a THIRD does not slip in beside them.
 *
 *   snippets.onChanged      the saved-snippet list, after a save nothing sees.
 *
 * `llmAudit.onRecorded` left the list on 2026-09-19 by being removed rather
 * than heard: there is no inspector UI to give it to — `/pulse`,
 * `/audit-export` and `/audit-clear` all READ the log — so main was running a
 * debounce timer and a send per request for nobody.
 *
 * Three were found when this check was written. `verify.onTurnCheck` had the
 * project's own typecheck running after every file-writing turn and
 * broadcasting the broken build into a room with no listener;
 * `lsp.onMissingServer` said which language the agent was editing with no
 * diagnostics at all. Both have surfaces now, and this list shrank to prove
 * it — which is what the exact-equality assertion below is for.
 *
 * Five of the six this list held were invisible while the check matched on the
 * member name alone: one `onChanged` prop on a React component vouched for
 * every `onChanged` on the bridge. Two of them have listeners now —
 * `claudemd.onChanged`, `dna.onChanged` and `architecture.onChanged` reach a
 * toast — which makes `/dna-run`'s own promise that "the broadcast will land"
 * true for the first time, and gives a typo in architecture.yaml the one
 * channel that can report it.
 */
const KNOWN_DARK_BROADCASTS = [
  'snippets.onChanged',
];

describe('renderer subscriptions', () => {
  it('listens to every broadcast the bridge forwards', () => {
    const called = rendererApiCalls();
    const unheard: string[] = [];
    for (const [ns, members] of bridgeApi) {
      for (const m of members) {
        // A subscription by shape: onX / onceX, the only members that exist to
        // receive something main decided to send.
        if (!/^on(ce)?[A-Z]/.test(m)) continue;
        if (!called.has(`${ns}.${m}`)) unheard.push(`${ns}.${m}`);
      }
    }
    // Exact equality, not a subset: a new dark broadcast fails here, and one
    // that gets a listener fails too — so the list shrinks when the debt is
    // paid instead of quietly outliving it.
    expect(unheard.sort()).toEqual(KNOWN_DARK_BROADCASTS);
  });
});

/**
 * A capability with no door.
 *
 * The preload bridge exists for exactly one consumer. A method on it that no
 * renderer file calls is not a small thing left undone — it is a whole feature
 * built, typed, handled in main, mirrored in two interfaces, and unreachable.
 * Terminal profiles were the case that made this check: main detected Git Bash,
 * cmd, PowerShell, pwsh, every WSL distro and `$SHELL`, persisted user-made
 * ones, honoured `create({ profileId })` down to the pty, and bridged all three
 * methods — while the only way to open a terminal was a `+` that always took
 * the default. Nothing was broken. Nothing was reachable either, and no test
 * had an opinion about that.
 *
 * The list below is a backlog, not a verdict: some of these are surfaces that
 * have not been built yet, some are probably dead and removable.
 * `terminalAI.explain` left it on 2026-09-19 the way an entry should: the
 * terminal helper's two halves are `suggest` and `explain`, the ask bar was
 * the door onto the first, and the failure strip is the door onto the second. Each needs
 * looking at on its own. What the exact-equality assertion buys is that a
 * FIFTY-SEVENTH cannot join them quietly — a bridge method added without a
 * caller fails here, in the same diff that added it, which is the only moment
 * anyone still remembers what it was for.
 *
 * It said thirty-two and listed twenty-seven while matching on the member name
 * alone. Twenty-nine more were sitting behind common English: `crash.list`,
 * `git.fetch`, `mcp.start`, `dna.save`, `extensions.uninstall` and the rest are
 * words the renderer says constantly about other things, so the guard could
 * never report them — including the five whole subsystems below (VSIX
 * extensions, crash reports, snippets, LSP navigation, PR checks) that reach
 * the bridge and stop there. Every entry added here was confirmed by grep
 * before it was written down.
 */
// `llmAudit.list` left this list on 2026-09-19: the log it reads had a
// handler, a bridge and a mirror since it was written and no surface at
// all, so `/pulse` showed an hour of totals while 3,380 records could only
// be read by opening the JSONL by hand. `/requests` is its door.
// Two more left on 2026-09-19. `github.defaultCloneDir` got its door: the
// clone overlay now SAYS where a repo will land, which the handler had been
// able to answer since it was written while `clone()` took a name and let
// main pick the folder silently. `workspace.listFiles` was deleted instead
// — it walks a file TREE for the rail Files tab, and that tab went on
// 2026-09-02 as an IDE surface. The renderer's own file needs are
// `getAllFiles` (flat, gitignore-aware) and `search`.
// Three more left on 2026-09-19. Themes from a .vsix were read and offered
// in Appearance while `install`, `list` and `uninstall` had handlers,
// bridges and mirrors and no caller: the only way to GET a .vsix there was
// to copy it into userData by hand, and the only way to remove one was to
// delete the folder. The manager beside the theme picker is deliberately
// narrow — install, see, remove — and each row prints the loader's own
// `kinds`, because this app registers themes and stops at grammars and
// snippets. The marketplace half stays on this list: offering to install
// what cannot load is the lie the install button exists to avoid.
const KNOWN_DOORLESS = [
  // The three WRITERS whose readers all have doors: the renderer calls
  // `architecture.getConfig`, `verify.getConfig` and `dna.get`, and none
  // of the three setters. That is the shape of a file-backed setting
  // rather than a missing surface — `.vellum/architecture.yaml` is edited
  // in the editor, `.vellum/dna.json` is WRITTEN BY the scan `dna.run`
  // triggers, and the verify config has no settings tab at all (its
  // reader is the diff overlay). An in-app editor for any of them is a
  // feature, not a repair, so they stay here until someone wants one.
  'architecture.setConfig',
  // The audit FEATURE has a door: `/export audit` calls `audit.saveAs`,
  // which writes the markdown through a native save dialog. This one
  // returns the same markdown as a STRING, and nothing wants it — a
  // redundant bridge method rather than a missing surface.
  'audit.exportSession',
  'dna.save',
  // The marketplace half of the .vsix loader, doorless on purpose: only
  // themes, grammars and snippets can load at all, so offering to install
  // what cannot run is the lie the install button exists to avoid. The
  // file-install half DOES have a door, beside the theme picker.
  'extensions.importFromVSCode',
  'extensions.installFromMarketplace',
  'extensions.searchMarketplace',
  'extensions.setEnabled',
  // Both have handlers in `ipc/git.ts`; what they lack is a surface. Blame
  // has never been drawn anywhere, and the diff panel reads its own hunks
  // rather than fetching a file at HEAD. Checked 2026-09-20.
  'git.blameLine',
  'git.getFileAtHead',
  // A manual rebuild of the dependency graph, and nothing needs one: main
  // builds it at boot AND on every workspace change, then calls `watch()`,
  // which keeps it incremental. A button would re-do what a chokidar
  // handle already did. Checked 2026-09-21.
  'graph.build',
  // `gh.currentUser()`. The PR surfaces render every `author` as plain
  // text, so nothing yet distinguishes the reader's own comment from
  // anyone else's — knowing "me" is what that would need. A feature, not
  // a repair. Checked 2026-09-21.
  'pr.currentUser',
  // The snippet STORE reads directories, and `/snippets-list` is its door.
  // There is no editor: a user writes the .json files, so save and delete
  // have nothing to call them and `onChanged` has nobody to notify. The
  // merge with extension snippets (ipc/snippets.ts) is on the LIST path.
  'snippets.delete',
  'snippets.onChanged',
  'snippets.save',
  // The other half of the profile feature: nothing on screen can CREATE a
  // profile, only pick a detected one. The picker shipped first because a
  // detected shell is the common case; an editor for custom ones is its own
  // surface and its own decision.
  'terminal.deleteProfile',
  'terminal.saveProfile',
  'verify.setConfig',
];

describe('bridged capabilities have a way in', () => {
  it('has a caller on screen for every method the bridge exposes', () => {
    const called = rendererApiCalls();
    const doorless: string[] = [];
    for (const [ns, members] of bridgeApi) {
      for (const m of members) if (!called.has(`${ns}.${m}`)) doorless.push(`${ns}.${m}`);
    }
    expect(doorless.sort()).toEqual(KNOWN_DOORLESS);
  });

  it('resolves calls by namespace, which is strictly stricter than by name', () => {
    // A guard on the guard. The resolver above replaced a bag of every word in
    // the renderer; if it ever regresses to matching bare names — or stops
    // matching at all — these two numbers say so before the baselines do.
    const calls = rendererApiCalls();
    const words = rendererIdentifiers();
    expect(calls.size).toBeGreaterThan(200);
    const vouchedByWordAlone = [...calls].filter((pair) => !words.has(pair.split('.')[1]!));
    expect(vouchedByWordAlone).toEqual([]);
    const bridged = [...bridgeApi].flatMap(([ns, ms]) => [...ms].map((m) => `${ns}.${m}`));
    const byName = bridged.filter((p) => words.has(p.split('.')[1]!)).length;
    const byNamespace = bridged.filter((p) => calls.has(p)).length;
    expect(byNamespace).toBeLessThan(byName);

    // The hole, stated as a fact rather than as prose: each of these is a
    // bridged method with no caller whose NAME the renderer says all the time
    // about something else. A bare-name match cannot report any of them.
    for (const pair of ['graph.build', 'extensions.setEnabled', 'dna.save']) {
      expect(KNOWN_DOORLESS).toContain(pair);
      expect(words.has(pair.split('.')[1]!)).toBe(true);
      expect(calls.has(pair)).toBe(false);
    }
  });
});
