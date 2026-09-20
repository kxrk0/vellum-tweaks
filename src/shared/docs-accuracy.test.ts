import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * CLAUDE.md calls itself "the authoritative guide to this repository", and it
 * is: every session reads it before touching anything. A wrong fact in it does
 * not sit quietly — it sends the next reader to a table or a file that does not
 * exist, and the cost is a whole turn.
 *
 * That is not hypothetical. On 2026-09-18 a session went looking for
 * `vector_chunks`, which the guide named twice and which has never existed; the
 * table is `vec_index`. Checking the rest of that section against the live
 * database and the code's own constants turned up five wrong facts:
 *
 *   `vector_chunks`          → `vec_index`, and different columns
 *   `snapshots(… files JSON)`→ `manifest`, plus `size` and `kind`
 *   `permissions-rules.json` → `permissions.json` (the SAME file said so 200 lines up)
 *   `crashes/*.json`         → `crashes.jsonl`, one file, not a directory
 *   "FTS5 contentless mirror, kept in sync via triggers"
 *                            → not contentless, and exactly one trigger, for DELETE
 *
 * So this test holds the names the guide states against the code that defines
 * them. It is the `brand.test.ts` idiom: a fact that is expensive to get wrong
 * and cheap to check.
 */
const ROOT = path.resolve(__dirname, '..', '..');
const read = (p: string): string => fs.readFileSync(path.join(ROOT, p), 'utf8');
const DOC = read('CLAUDE.md');

/** Every source file under src/, repo-relative. */
function walkSrc(dir = 'src', out: string[] = []): string[] {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = dir + '/' + e.name;
    if (e.isDirectory()) walkSrc(rel, out);
    else out.push(rel);
  }
  return out;
}

/** A name the guide must state, and the source file that proves it. */
const NAMES: Array<{ name: string; from: string }> = [
  { name: 'vec_index', from: 'src/main/index/vector-store.ts' },
  { name: 'permissions.json', from: 'src/main/permissions/rules-store.ts' },
  { name: 'crashes.jsonl', from: 'src/main/crash/crash-reporter.ts' },
  { name: 'spend-limits.json', from: 'src/main/spend/spend-manager.ts' },
  { name: 'plugins-state.json', from: 'src/main/plugins/plugin-host.ts' },
  { name: 'hooks.json', from: 'src/main/hooks/manager.ts' },
  { name: 'marketplace-cache.json', from: 'src/main/plugins/marketplace-fetcher.ts' },
  { name: 'bootstrap-error.log', from: 'src/main/index.ts' },
];

describe('CLAUDE.md names things that exist', () => {
  it.each(NAMES)('$name is in the code AND in the guide', ({ name, from }) => {
    expect(read(from), `${from} no longer declares ${name}`).toContain(name);
    expect(DOC, `the guide does not mention ${name}`).toContain(name);
  });
});

/**
 * Retired names, allowed only in a sentence that says they are retired — the
 * guide explains the `vector_chunks` mistake on purpose, and that line must not
 * read as the fact it is correcting.
 */
describe('a name that was wrong stays labelled as wrong', () => {
  const RETIRED = ['vector_chunks', 'permissions-rules.json', 'crashes/*.json'];
  const DISCLAIMER = /never|not a directory|used to|retired|no longer|corrected/i;

  it.each(RETIRED)('%s appears only where it is disowned', (bad) => {
    const offenders = DOC.split('\n').filter(
      (line) => line.includes(bad) && !DISCLAIMER.test(line)
    );
    expect(offenders, `${bad} is stated as a fact`).toEqual([]);
  });
});

/**
 * The FTS claim, because its two halves were both wrong in a way that would
 * mislead anyone debugging search: a contentless table and a trigger that does
 * not exist send you looking in the wrong place for a missing row.
 */
describe('the FTS description matches the store', () => {
  const store = read('src/main/persistence/chat-store.ts');

  it('says the insert is manual, because there is no insert trigger', () => {
    expect(store).toContain('INSERT INTO messages_fts(rowid, chat_id, role, body)');
    expect(DOC).toMatch(/every INSERT is the manual one/);
  });

  it('says an empty body is skipped, which is why the counts differ', () => {
    // 862 messages against 861 FTS rows on the machine where this was found.
    // Without this sentence that gap reads as corruption.
    expect(store).toContain('if (body) {');
    expect(DOC).toMatch(/SKIPS an empty body/);
  });
});

/**
 * The tool count, because the guide states it four times and the registry
 * states it once.
 *
 * On 2026-09-18 the heading said "eighteen", two paragraphs said "sixteen",
 * the entry beneath them said "16-entry", and `ALL` held seventeen — four
 * numbers for one fact, none of them right, in the section whose whole point
 * is that adding a tool is a decision. The measured footprint beside them was
 * as stale: 9.7 KB against a real 13.2.
 *
 * So the number comes from the array, in the spelling the guide uses.
 */
describe('CLAUDE.md agrees with the registry about how many tools there are', () => {
  const registry = read('src/main/tools/registry.ts');
  const body = registry.slice(
    registry.indexOf('const ALL: Tool[] = ['),
    registry.indexOf('\n];', registry.indexOf('const ALL: Tool[] = ['))
  );
  const count = [...body.matchAll(/^\s*\w+,\s*$/gm)].length;
  const WORDS: Record<number, string> = {
    14: 'fourteen', 15: 'fifteen', 16: 'sixteen', 17: 'seventeen',
    18: 'eighteen', 19: 'nineteen', 20: 'twenty',
  };

  it('reads a plausible count out of the ALL array', () => {
    expect(count).toBeGreaterThan(10);
    expect(count).toBeLessThanOrEqual(20);
  });

  it('heads the section with that many tools, spelled out', () => {
    expect(DOC).toContain(`### Tools — ${WORDS[count]}, on purpose`);
  });

  it('gives the same number to the registry entry', () => {
    expect(DOC).toContain(`the ${count}-entry \`ALL: Tool[]\``);
  });

  it('states no OTHER number of tools anywhere in that section', () => {
    const from = DOC.indexOf('### Tools —');
    const section = DOC.slice(from, DOC.indexOf('\n### ', from + 10));
    for (const [n, word] of Object.entries(WORDS)) {
      if (Number(n) === count) continue;
      // `\\b`, not `\b`: inside a template literal `\b` is the backspace
      // character, and a pattern nothing can match is a test that always
      // passes — which is what this one did when it was written.
      expect(section, `the section still says "${word}"`).not.toMatch(
        new RegExp(`\\b${word}\\b`, 'i')
      );
    }
  });
});

/**
 * The facts a reader acts on without checking.
 *
 * Every one of these was wrong on 2026-09-19, and each in the same way: the
 * code moved and the sentence did not. The guide said thirteen agent modes
 * (there are three, and nine of the names it listed are not ModeIds any more),
 * `sandbox: false` for a window created with `sandbox: true`, a version four
 * minor releases old, window dimensions the code had abandoned, and an
 * auto-compact threshold of 75% that the 150k ceiling makes 15% on a
 * 1M-context model.
 *
 * Held against the code that defines them, the same way the tool count is.
 */
describe('CLAUDE.md agrees with the code about itself', () => {
  it('states the version in package.json', () => {
    const version = JSON.parse(read('package.json')).version as string;
    expect(DOC).toContain(`\`package.json\` v${version}`);
  });

  it('states the window size and pre-paint colour the main process uses', () => {
    const main = read('src/main/index.ts');
    const width = /^\s*width: (\d+),/m.exec(main)?.[1];
    const height = /^\s*height: (\d+),/m.exec(main)?.[1];
    const colour = /backgroundColor:\s*'(#[0-9A-Fa-f]{6})'/.exec(main)?.[1];
    expect(width, 'could not read the window width').toBeTruthy();
    expect(DOC).toContain(`frameless ${width}×${height} dark window`);
    expect(DOC).toContain(`(\`${colour}\``);
  });

  it('states the sandbox flag the window is actually created with', () => {
    const main = read('src/main/index.ts');
    const sandbox = /^\s*sandbox: (true|false),/m.exec(main)?.[1];
    expect(sandbox, 'could not read the sandbox flag').toBeTruthy();
    expect(DOC).toContain(`\`sandbox: ${sandbox}\``);
    expect(DOC).not.toContain(`\`sandbox: ${sandbox === 'true' ? 'false' : 'true'}\``);
  });

  it('names every mode the MODES map has, and none it does not', () => {
    const modes = read('src/main/agent/modes.ts');
    const ids = /export type ModeId =([^;]+);/.exec(modes)?.[1] ?? '';
    const names = [...ids.matchAll(/'([a-z-]+)'/g)].map((m) => m[1]!);
    expect(names.length).toBeGreaterThan(0);

    const from = DOC.indexOf('- `agent/modes.ts`');
    const line = DOC.slice(from, DOC.indexOf('\n- `', from + 5));
    for (const name of names) {
      expect(line, `the modes line does not name \`${name}\``).toContain(`\`${name}\``);
    }
    // The count is stated in words, and thirteen of anything is the old claim.
    expect(line).not.toMatch(/\b13 modes\b/);
  });

  it('states the auto-compact rule, ceiling included', () => {
    const compactor = read('src/main/agent/compactor.ts');
    const ratio = /const AUTO_COMPACT_THRESHOLD = ([\d.]+);/.exec(compactor)?.[1];
    const ceiling = /const AUTO_COMPACT_CEILING_TOKENS = ([\d_]+);/.exec(compactor)?.[1];
    expect(ratio).toBeTruthy();
    expect(ceiling).toBeTruthy();
    const from = DOC.indexOf('- `agent/compactor.ts`');
    const line = DOC.slice(from, DOC.indexOf('\n- `', from + 5));
    expect(line).toContain(ratio!);
    expect(line).toContain(ceiling!.replace(/_/g, ''));
    // A bare "75%" with no ceiling beside it is the sentence that was wrong.
    expect(line).not.toMatch(/fills \(≥75% by default\)/);
  });

  it('names every check script CI gates on', () => {
    // The old version of this assertion was `check:bundle|:${suffix}`, an
    // alternation that passed for any suffix as long as the doc said
    // `check:bundle` somewhere — green without guarding anything.
    const scripts = JSON.parse(read('package.json')).scripts as Record<string, string>;
    const checks = Object.keys(scripts).filter((k) => k.startsWith('check:'));
    expect(checks.length).toBeGreaterThan(0);
    for (const c of checks) {
      const suffix = c.slice('check:'.length);
      const named = DOC.includes(c) || DOC.includes(`\`:${suffix}\``);
      expect(named, `the commands table never mentions ${c}`).toBe(true);
    }
  });

  it('gates on nothing that package.json does not define', () => {
    // `check:changelog` guarded a `changelog.body` dictionary key. The key went
    // with the post-update changelog on 2026-09-18 and the gate crashed every
    // CI run from then until it was removed — a red build nobody was reading.
    const scripts = JSON.parse(read('package.json')).scripts as Record<string, string>;
    const ci = read('.github/workflows/ci.yml');
    const invoked = [...ci.matchAll(/npm run ([\w:-]+)/g)].map((m) => m[1]!);
    expect(invoked.length).toBeGreaterThan(3);
    for (const name of new Set(invoked)) {
      expect(scripts[name], `ci.yml runs \`npm run ${name}\`, which package.json does not define`).toBeTruthy();
    }
  });

  it('points every script at a file that is there', () => {
    const scripts = JSON.parse(read('package.json')).scripts as Record<string, string>;
    for (const [name, body] of Object.entries(scripts)) {
      for (const m of body.matchAll(/(scripts\/[\w.-]+\.(?:mjs|js|cjs))/g)) {
        const rel = m[1]!;
        expect(
          fs.existsSync(path.join(ROOT, rel)),
          `\`${name}\` runs ${rel}, which does not exist`
        ).toBe(true);
      }
    }
  });

  /**
   * Every tool the model can call is described in the guide.
   *
   * The guide named `browser_navigate` and `browser_screenshot` as separate
   * tools; the surface was consolidated into ONE `browser` with an `action`
   * enum, and `browser` is the most-used tool in real work here — 102 of 448
   * calls across seven conversations. A reader following the guide would have
   * looked for two tools that do not exist and missed the one that does.
   *
   * Only this direction is checked. The guide deliberately names RETIRED tools
   * — the removed git/npm wrappers, the names archived transcripts replay
   * through — so a name it mentions is not required to exist.
   */
  it('describes every tool the registry actually has', () => {
    const names = [
      ...read('src/main/tools/registry.ts').matchAll(/^\s{2}([a-zA-Z]+Tool),?$/gm)
    ].map((m) => m[1]!);
    expect(names.length).toBeGreaterThan(10);
    const files = fs
      .readdirSync(path.join(ROOT, 'src/main/tools'))
      .filter((f) => f.endsWith('.ts') && !f.includes('.test.'));
    const declared = new Set<string>();
    for (const f of files) {
      for (const m of read(`src/main/tools/${f}`).matchAll(/name: '([a-z_]+)'/g)) {
        declared.add(m[1]!);
      }
    }
    const missing = [...declared].filter((n) => !DOC.includes(`\`${n}\``));
    expect(missing, 'tools the guide never names').toEqual([]);
  });

  /**
   * Every file the guide names is a file that is there.
   *
   * This is the broadest of these checks and the one that pays for itself:
   * the header's own example — a session sent to `vector_chunks` — is this
   * failure with a table instead of a path. Measured when it was written, the
   * guide named SIX source files that do not exist anywhere in the tree. Four
   * were whole subsystems described in the present tense (`tab/engine.ts`,
   * `inline-ai/engine.ts`, `browser/agent-browser.ts`, `hub/InspectPanel.tsx`)
   * and two were modules deleted earlier the same day, which is how fast this
   * rots when nothing watches it.
   *
   * CLAUDE.md is read into the system prompt every turn, so a path that
   * resolves nowhere is not a stale comment — it is the model being told to
   * go and look.
   */
  describe('every file the guide names', () => {
    /** The prefixes the guide uses for paths created at RUNTIME, not in git. */
    const RUNTIME = ['.vellum/', 'userData/', '~/', 'release/', 'out/'];

    /** Paths written as illustrations, which is why they do not resolve. */
    const ILLUSTRATIONS = new Set([
      // The fuzzy path scorer's worked example: `compactor` scored against a
      // path in a directory this repo does not have, which is the point.
      'src/other/compactor.ts',
    ]);

    /**
     * The roots the guide writes paths relative to. Each subsystem map drops
     * its own prefix: `agent/agent.ts` under main, `chat/PlanDock.tsx` under
     * the renderer's components.
     */
    const ROOTS = [
      '',
      'src/main',
      'src/renderer/src',
      'src/renderer/src/components',
      'src',
      'src/cli',
    ];

    const EXT = /\.(tsx?|mjs|cjs|jsx?|json|md|yaml|yml)$/;

    /**
     * Where something WENT is worth keeping, so a name the guide marks as
     * gone is exempt. The mark has to be on the NAME and not on its line:
     * several bullets here are one enormous line carrying dozens of paths,
     * and a line-level rule would let one strikethrough excuse all of them.
     * Either the name is struck through itself, or a REMOVED sits just
     * before it.
     */
    const EPITAPH_REACH = 120;
    const isEpitaph = (index: number, tok: string): boolean => {
      if (DOC.includes('~~`' + tok + '`~~')) return true;
      return /\bREMOVED\b/.test(DOC.slice(Math.max(0, index - EPITAPH_REACH), index));
    };

    it('resolves to something on disk', () => {
      const named = new Set<string>();
      for (const m of DOC.matchAll(/`([^`\n]+)`/g)) {
        const tok = m[1]!.trim();
        if (isEpitaph(m.index!, tok)) continue;
        if (!tok.includes('/')) continue;
        if (!EXT.test(tok)) continue;
        // A command, a glob or an expression is not a path.
        if (/[ (){}<>*$|]/.test(tok)) continue;
        if (tok.startsWith('http')) continue;
        if (RUNTIME.some((r) => tok.startsWith(r))) continue;
        if (ILLUSTRATIONS.has(tok)) continue;
        named.add(tok);
      }
      // A regex that matched nothing would pass this test silently.
      expect(named.size).toBeGreaterThan(100);

      const missing = [...named].filter(
        (tok) => !ROOTS.some((r) => fs.existsSync(path.join(ROOT, r, tok)))
      );
      expect(missing, 'paths in CLAUDE.md that resolve nowhere').toEqual([]);
    });
  });

  it('names every tab the rail actually has', () => {
    // The union grew an `artifacts` tab and the guide listed four of five.
    // A rail tab is a whole surface; the reader who does not know it is there
    // cannot find it, and the model cannot mention it.
    const layout = read('src/renderer/src/stores/layout.ts');
    const union = /export type RailTab =([^;]+);/.exec(layout)?.[1] ?? '';
    const tabs = [...union.matchAll(/'([a-z-]+)'/g)].map((m) => m[1]!);
    expect(tabs.length).toBeGreaterThan(3);

    const from = DOC.indexOf('`HubRightRail`');
    expect(from).toBeGreaterThan(-1);
    const section = DOC.slice(from, from + 4000);
    for (const tab of tabs) {
      expect(section, `the rail description never names \`${tab}\``).toContain(tab);
    }
  });

  it('buries nothing that is still in the tree', () => {
    // The converse of the path gate above, and the half this guide has
    // twice been caught by from the other side: it described `AgentBrowser`
    // and an Inspect rail in the PRESENT tense for weeks after they were
    // gone, which sent every session looking for them. The mirror failure
    // is cheaper to make and just as expensive to read — strike something
    // out, change your mind, and the guide now tells the next reader that a
    // live surface is dead.
    //
    // `~~x~~` is this file's own epitaph mark. Only two shapes are judged:
    // a PATH must not resolve, and a PascalCase SYMBOL must not be
    // declared. A bare lower-case word is skipped, because `pulse` is both
    // a removed directory and an ordinary noun, and a gate that guesses is
    // worse than no gate.
    const struck = [...new Set([...DOC.matchAll(/~~`?([^~`]+)`?~~/g)].map((m) => m[1]!.trim()))];
    expect(struck.length, 'no epitaphs found — did the mark change?').toBeGreaterThan(5);

    const files = walkSrc();
    const rels = files.map((f) => f.replace(/\\/g, '/'));
    const code = files
      .filter((f) => /\.tsx?$/.test(f))
      .map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8'))
      .join('\n');

    const risen: string[] = [];
    for (const token of struck) {
      if (/^[\w-]+\/[\w./-]+$/.test(token) || /\.tsx?$/.test(token)) {
        if (rels.some((r) => r.endsWith(token))) risen.push(`${token} (file exists)`);
        continue;
      }
      if (/^[A-Z][A-Za-z0-9]*$/.test(token)) {
        const declared = new RegExp(
          `(?:class|function|const|interface|type|enum)\\s+${token}\\b`
        ).test(code);
        if (declared) risen.push(`${token} (still declared)`);
      }
    }
    expect(risen, `the guide buries things that are still here: ${risen.join(', ')}`).toEqual([]);
  });

  it('names every settings tab there is, and none there is not', () => {
    // The guide claimed "20+ tabs" and listed eighteen names, NINE of which
    // were not tabs — models, snapshots, verify, audit, marketplace, themes,
    // accessibility, license, theme — while omitting six that are: account,
    // general, memory, rules, skills, recipes. There are sixteen.
    //
    // Both halves cost the same thing. A reader sent to a Verify tab looks
    // for a surface that was never built; a reader who never hears of the
    // Skills tab does not know skills can be managed at all. And this file
    // is read into the system prompt every turn, so the model pays for it on
    // every one.
    const settings = read('src/renderer/src/components/Settings.tsx');
    const list = /export const ALL_SECTION_IDS: SettingsTab\[\] = \[([\s\S]*?)\];/.exec(settings);
    expect(list, 'ALL_SECTION_IDS not found in Settings.tsx').toBeTruthy();
    const ids = [...list![1]!.matchAll(/'([a-z-]+)'/g)].map((m) => m[1]!);
    expect(ids.length).toBeGreaterThan(10);

    const from = DOC.indexOf('- `settings/`');
    expect(from, 'no settings bullet in CLAUDE.md').toBeGreaterThan(-1);
    const bullet = DOC.slice(from, DOC.indexOf('\n- ', from + 1));

    const named = [...bullet.matchAll(/`([a-z-]+)`/g)].map((m) => m[1]!);
    const missing = ids.filter((id) => !named.includes(id));
    expect(missing, `settings tabs the guide never names: ${missing.join(', ')}`).toEqual([]);

    // The other direction, which is the half that sends a reader looking for
    // a surface that does not exist. Only backticked lower-case tokens are
    // taken as tab claims; ordinary prose is not.
    const invented = named.filter((n) => !ids.includes(n));
    expect(invented, `the guide names tabs that are not tabs: ${invented.join(', ')}`).toEqual([]);
  });

  it('has a section for the project brain, which is 24 modules', () => {
    // It was absent entirely, which is how a subsystem this size goes
    // unnoticed by the next reader.
    expect(DOC).toContain('### Project brain');
    expect(DOC).toContain('`.vellum/brain/`');
    expect(DOC).toContain('brain/brain-store.ts');
  });
});

/**
 * Channels the guide names.
 *
 * `IPC.X.Y` is a precise claim: the guide reads into the system prompt every
 * turn, and a channel written there in the present tense is where the next
 * session goes looking. On 2026-09-20 one of the eleven was invented — the
 * guide said "`IPC.Plan.Get` reads the third on a session switch", and there
 * has never been a `Plan` namespace at all. The replay it described was
 * invented with it (see the ui_meta block below): the plan survives a session
 * switch through the ordinary transcript, because `GetHistory` carries each
 * tool call's `input` and `historyToTurns` hands it to `PlanDock` as
 * `finalInput`. A simpler route than the one the guide gave it, and a real
 * one.
 *
 * The same shape as the `InspectPanel` paragraph this file already buries:
 * whether it was built and withdrawn or only ever written down, the claim was
 * sending each session to look for it.
 */
describe('the IPC channels CLAUDE.md names', () => {
  /**
   * Written plainly and correctly absent. An exact list with a reason each,
   * the way `KNOWN_DOORLESS` is exact: an approximate guard drifts until it
   * guards nothing.
   */
  const NOT_CHANNELS: Record<string, string> = {
    'Foo.Bar': "the guide's own placeholder in the IPC-discipline rule",
    'Pulse.Changed': 'named as removed, in the sentence that removed it',
  };

  /** `{ Ns: 'body' }` for every namespace the constant declares. */
  function namespaces(): Map<string, string> {
    const src = read('src/shared/ipc-channels.ts');
    const out = new Map<string, string>();
    const re = /^ {2}([A-Za-z0-9_]+): \{([\s\S]*?)^ {2}\},/gm;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) out.set(m[1]!, m[2]!);
    return out;
  }

  it('are channels that exist', () => {
    const blocks = namespaces();
    expect(blocks.size).toBeGreaterThan(50);

    const named = [
      ...new Set(
        [...DOC.matchAll(/IPC\.([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)/g)].map((m) => `${m[1]}.${m[2]}`)
      ),
    ].sort();
    expect(named.length).toBeGreaterThan(5);

    const phantom = named.filter((ref) => {
      if (ref in NOT_CHANNELS) return false;
      const [ns, key] = ref.split('.') as [string, string];
      const body = blocks.get(ns);
      return !body || !new RegExp(`^\\s*${key}:`, 'm').test(body);
    });
    expect(
      phantom,
      `the guide names these channels and ipc-channels.ts does not declare them: ${phantom.join(', ')}`
    ).toEqual([]);
  });

  it('does not exempt a channel that turned out to be real', () => {
    // An exemption is a statement about the code too. If one of these ever
    // becomes a channel, the list is now hiding a fact instead of recording
    // one — the reason `KNOWN_DOORLESS` is checked in both directions.
    const blocks = namespaces();
    for (const ref of Object.keys(NOT_CHANNELS)) {
      const [ns, key] = ref.split('.') as [string, string];
      const body = blocks.get(ns);
      const exists = Boolean(body) && new RegExp(`^\\s*${key}:`, 'm').test(body!);
      expect(exists, `${ref} is a real channel now — drop it from NOT_CHANNELS`).toBe(false);
    }
  });
});

/**
 * Replay metadata, which is one scope and not three.
 *
 * The guide described `ui_meta` as carrying tool displays, `VerifyResult[]`
 * under a `turn` scope, and the chat's plan under `plan`/`current`, and said
 * "GetHistory joins the first two back". It joins ONE. Nothing in main has
 * ever written a `turn` row — `saveUiMeta` has exactly one caller — and the
 * single reader in `ipc/chat.ts` handles `scope === 'tool'` and nothing else,
 * so a `turn` row written tomorrow would be loaded and dropped on the floor.
 * `plan` was not even in the store's own union.
 *
 * The union is narrowed to what is real, and this holds it there: a scope the
 * store accepts is one something writes and something reads. Anything else is
 * a door into a room with no floor.
 */
/*
 * There is deliberately no third gate asserting the guide names exactly these
 * scopes. Two attempts at one failed on the paragraph EXPLAINING the fix — a
 * correction has to be able to name what it retired, and a regex over prose
 * cannot tell a present-tense claim from an epitaph. The property that
 * matters is a property of the code, so it is read from the code.
 */
describe('the ui_meta scopes', () => {
  it('are each written by something and read by something', () => {
    const store = read('src/main/persistence/chat-store.ts');
    const sig = /saveUiMeta\(\s*chatId: string,\s*scope: ([^,]+),/.exec(store);
    expect(sig, 'saveUiMeta no longer declares its scopes inline').toBeTruthy();
    const scopes = [...sig![1]!.matchAll(/'([a-z]+)'/g)].map((m) => m[1]!);
    expect(scopes.length).toBeGreaterThan(0);

    // Comments stripped, because this asks what the code DOES. Mutation
    // caught the first version passing on the doc comment above `saveUiMeta`,
    // which quotes the reader's own condition while explaining why the union
    // was narrowed — the same trap the run-evals gate hit, and the same fix.
    // A gate a sentence can satisfy is not a gate.
    const main = walkSrc('src/main')
      .filter((f) => /\.ts$/.test(f) && !/\.test\.ts$/.test(f))
      .map((f) => read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''))
      .join('\n');

    for (const scope of scopes) {
      expect(
        new RegExp(`saveUiMeta\\([^)]*'${scope}'`).test(main),
        `nothing writes a ui_meta row with scope '${scope}'`
      ).toBe(true);
      expect(
        new RegExp(`scope === '${scope}'`).test(main),
        `nothing reads a ui_meta row with scope '${scope}' — it would be loaded and dropped`
      ).toBe(true);
    }
  });
});

/**
 * The helper classes the guide hands the next session.
 *
 * CLAUDE.md is read into the system prompt every turn, so a class it names
 * that does not exist sends each session looking for it — the same cost as
 * the Inspect rail it described for two weeks, and the `vector_chunks` table
 * that cost a session a turn on 2026-09-18. Two of the eleven on its Helper
 * classes line were never in `globals.css`: `vlm-h3`, beside a `vlm-h1` and
 * `vlm-h2` that are, and `vlm-chat-status-cost-pill`, whose feature — a
 * per-turn token count in the status bar — was never built either.
 *
 * Scoped to that ONE line on purpose. `vlm-rail-width` is named elsewhere in
 * the guide and is a localStorage key, not a class; a gate that swept every
 * backticked `vlm-` name in the file would report it and be wrong.
 */
describe('the helper classes CLAUDE.md names', () => {
  const line = DOC
    .split(/\r?\n/)
    .find((l) => l.startsWith('- Helper classes:'));

  const css = read('src/renderer/src/styles/globals.css');

  it('found the line it is about', () => {
    expect(line, 'the Helper classes line moved or was renamed').toBeTruthy();
  });

  it('every one of them is a selector in globals.css', () => {
    const named = [...new Set([...(line ?? '').matchAll(/`(vlm-[a-z0-9-]+)/g)].map((m) => m[1]!))];
    expect(named.length).toBeGreaterThan(5);

    const missing = named.filter((n) => {
      // The guide writes families as `vlm-quickfile-*`; the backtick capture
      // stops at the star, so a trailing dash means "anything under here".
      // A FAMILY (`vlm-quickfile-*`) is a prefix; an exact name needs a
      // selector boundary, or `.vlm-h2` is vouched for by `.vlm-h2-RENAMED`.
      if (n.endsWith('-')) return !css.includes('.' + n.slice(0, -1));
      return !new RegExp('\\.' + n + '(?![A-Za-z0-9_-])').test(css);
    });
    expect(
      missing,
      `named on the Helper classes line and not in globals.css:\n${missing.join('\n')}`
    ).toEqual([]);
  });
});

/**
 * AGENTS.md, the other file this app reads into its own system prompt.
 *
 * It says so itself: "Both files are loaded into this app's own system prompt
 * when the workspace is this repository. Every line here is paid for on every
 * turn." So a stale line is not a browsing inconvenience, it is a wrong fact
 * handed to the model on every request — and the file has rotted before: its
 * own opening records that it went on describing 118 tools and a CLI nobody
 * had built.
 *
 * It had rotted again, in the one place a session acts on immediately. The
 * release rule read "The line is `0.4.x`: the next release is `0.4.1`, then
 * `0.4.2`" while `package.json` said 0.4.3 — so the guide to shipping named a
 * version shipped twice over, and the only correct reading of it was that the
 * product had never been released. A sentence that carries a copy of a number
 * goes stale the moment that number moves; it points at `package.json` now.
 *
 * The rest of its countable claims were checked against the code the same
 * afternoon and were right — eleven dictionaries, a ceiling of twenty tools,
 * every `npm run` it names, `assertVersionStep()` in the file it names — so
 * what follows holds the ones that can drift without anybody noticing. The
 * prose is not gated and should not be; these are the facts with a source of
 * truth in the tree.
 */
describe('AGENTS.md', () => {
  const AGENTS = fs.readFileSync(path.join(process.cwd(), 'AGENTS.md'), 'utf-8');
  const pkg = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf-8')
  ) as { version: string; scripts: Record<string, string> };

  it('names the release line the package is on', () => {
    const line = /The line is `(\d+)\.(\d+)\.x`/.exec(AGENTS);
    expect(line, 'AGENTS.md stopped naming the release line').toBeTruthy();
    const [major, minor] = pkg.version.split('.');
    expect(`${line![1]}.${line![2]}`).toBe(`${major}.${minor}`);
  });

  it('carries no copy of the version number', () => {
    // The shape that rotted: a specific next release, written down, wrong the
    // moment one ships. `package.json` is the one place it lives.
    const pinned = [...AGENTS.matchAll(/`(\d+\.\d+\.\d+)`/g)].map((m) => m[1]!);
    expect(pinned, 'a pinned version in a file read on every turn').toEqual([]);
  });

  it('names only npm scripts that exist', () => {
    const named = new Set(
      [...AGENTS.matchAll(/npm run ([a-z][a-z0-9:-]*)/g)].map((m) => m[1]!)
    );
    expect(named.size, 'AGENTS.md names no npm script at all').toBeGreaterThan(8);
    for (const script of named) {
      expect(
        pkg.scripts[script],
        `AGENTS.md tells a session to run \`npm run ${script}\`, which does not exist`
      ).toBeTruthy();
    }
  });

  it('counts the dictionaries the way the directory does', () => {
    const dir = path.join(process.cwd(), 'src', 'renderer', 'src', 'i18n');
    const locales = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'index.ts').length;
    const WORDS: Record<string, number> = { nine: 9, ten: 10, eleven: 11, twelve: 12 };
    const claimed = /\b(nine|ten|eleven|twelve)\s+dictionaries/i.exec(AGENTS)?.[1];
    expect(claimed, 'AGENTS.md stopped saying how many dictionaries there are').toBeTruthy();
    expect(WORDS[claimed!.toLowerCase()]).toBe(locales);
  });

  it('states the tool ceiling the test enforces', () => {
    const registry = fs.readFileSync(
      path.join(process.cwd(), 'src', 'main', 'tools', 'registry.test.ts'),
      'utf-8'
    );
    const ceiling = /const CEILING = (\d+)/.exec(registry)?.[1];
    expect(ceiling, 'registry.test.ts stopped declaring a CEILING').toBeTruthy();
    const WORDS: Record<string, string> = { '15': 'fifteen', '20': 'twenty', '25': 'twenty-five' };
    expect(WORDS[ceiling!], `no word here for a ceiling of ${ceiling}`).toBeTruthy();
    expect(AGENTS, `the ceiling is ${ceiling} and AGENTS.md says otherwise`).toContain(
      `above ${WORDS[ceiling!]} tools`
    );
  });

  it('points at the file the release guard is really in', () => {
    // The paragraph names a function AND a path. The function moved once
    // already, from the renderer's host.ts, where a reader would find nothing.
    const named = /`assertVersionStep\(\)` in\s+`([^`]+)`/.exec(AGENTS)?.[1];
    expect(named, 'AGENTS.md stopped naming where the release guard lives').toBeTruthy();
    const src = fs.readFileSync(path.join(process.cwd(), named!), 'utf-8');
    expect(src, `${named} does not define assertVersionStep`).toContain(
      'function assertVersionStep'
    );
  });
});
