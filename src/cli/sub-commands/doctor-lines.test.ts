import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';
import {
  mcpLine,
  crashLines,
  pluginLine,
  skillsLine,
  lspLine,
  archLine,
  instructionsLine,
  shortReason,
} from './doctor-lines';

/**
 * `vellum doctor` could not tell its own failure from an empty setup.
 *
 * Both headless loaders caught everything and returned a zeroed summary, so
 * `mcp 0/0 connected · 0 tools` meant either "nothing configured" or "the
 * loader threw". Until 2026-09-22 the second was the norm in a published
 * install — every `await import` into main failed there — and doctor reported
 * the machine as clean.
 */

describe('mcpLine', () => {
  const base = { serverCount: 0, connectedCount: 0, toolCount: 0, manager: null, failure: null };

  it('says nothing is configured when nothing is', () => {
    expect(mcpLine(base)).toContain('no servers configured');
  });

  it('counts them when there are some', () => {
    expect(mcpLine({ ...base, serverCount: 2, connectedCount: 1, toolCount: 7 })).toContain(
      '1/2 connected · 7 tools'
    );
  });

  it('and says UNAVAILABLE, with the reason, when it never looked', () => {
    // The whole point: this must not read as a clean machine.
    const line = mcpLine({ ...base, failure: 'Cannot find module …/providers/registry.ts' });
    expect(line).toContain('unavailable');
    expect(line).toContain('Cannot find module');
    expect(line).not.toContain('0/0');
  });

  it('a failure outranks a count, even a plausible one', () => {
    // A loader that threw half way could carry both; what it measured before
    // it failed is not a number anybody should read.
    const line = mcpLine({ ...base, serverCount: 3, failure: 'transport closed' });
    expect(line).toContain('unavailable');
    expect(line).not.toContain('3');
  });
});

describe('pluginLine', () => {
  const base = { total: 0, enabled: 0, host: null, failure: null };

  it('separates none-installed from never-looked', () => {
    expect(pluginLine(base)).toContain('none installed');
    expect(pluginLine({ ...base, failure: 'EACCES' })).toContain('unavailable');
  });

  it('counts them when there are some', () => {
    expect(pluginLine({ ...base, total: 3, enabled: 2 })).toContain('2/3 enabled');
  });
});

describe('skillsLine', () => {
  const base = { builtIn: 0, user: 0, workspace: 0, workspaceTrusted: false, failure: null };

  it('doctor said nothing about skills at all before this', () => {
    expect(skillsLine({ ...base, builtIn: 3 })).toContain('3 built-in');
  });

  it('separates none-found from never-looked', () => {
    expect(skillsLine(base)).toContain('none found');
    expect(skillsLine({ ...base, failure: 'EACCES' })).toContain('unavailable');
  });

  it('names only the sources that have any', () => {
    const line = skillsLine({ ...base, builtIn: 3, user: 0, workspace: 0 });
    expect(line).not.toContain('user');
    expect(line).not.toContain('project');
  });

  it('and the untrusted case IS the line, with the way out', () => {
    // This is the failure three ticks of this loop were about, and every one
    // of them was silent: the trust notice reaches a model mid-turn and
    // nothing else ever says it.
    const line = skillsLine({ ...base, builtIn: 3, workspace: 2, workspaceTrusted: false });
    expect(line).toContain('2 project');
    expect(line).toContain('not trusted');
    expect(line).toContain('vellum trust add');
  });

  it('says nothing about trust once the folder is trusted', () => {
    const line = skillsLine({ ...base, builtIn: 3, workspace: 2, workspaceTrusted: true });
    expect(line).toContain('2 project');
    expect(line).not.toContain('trust');
  });

  it('nor for a folder with no project skills to withhold', () => {
    // A repository with none is not in this state, and a warning there would
    // be noise in every directory a user runs the command from.
    const line = skillsLine({ ...base, builtIn: 3, workspaceTrusted: false });
    expect(line).not.toContain('trust');
  });
});

describe('shortReason', () => {
  it('takes the sentence, not the stack', () => {
    expect(shortReason('Cannot find module x\n    at foo (bar.js:1:1)')).toBe(
      'Cannot find module x'
    );
  });

  it('bounds a long one — doctor is a snapshot somebody pastes', () => {
    expect(shortReason('x'.repeat(200))).toHaveLength(90);
  });

  it('never answers with nothing, which would read as no reason at all', () => {
    expect(shortReason('')).toBe('unknown error');
    expect(shortReason('\n\n')).toBe('unknown error');
  });
});

describe('the loaders record it', () => {
  /**
   * The lines are pure, so every case above passes on loaders whose catch
   * still returns zeros — which is the state this shipped in.
   */
  const read = (rel: string): string =>
    stripComments(fs.readFileSync(path.join(__dirname, '..', rel), 'utf8'))
      .split('\r\n')
      .join('\n');

  // The reason has to come FROM the error. `failure:` alone matched a catch
  // that recorded `null`, which is the zeroed summary this replaced.
  const recordsTheError = /catch\s*\(\s*err[\s\S]{0,200}?failure:\s*err instanceof Error \? err\.message/;

  it('the MCP loader puts the reason in its summary', () => {
    expect(read('bridge/mcp-loader.ts')).toMatch(recordsTheError);
  });

  it('the plugin loader does too', () => {
    expect(read('bridge/plugin-loader.ts')).toMatch(recordsTheError);
  });

  it('the skill loader does too', () => {
    expect(read('bridge/skill-loader.ts')).toMatch(recordsTheError);
  });

  it('and it BINDS the workspace, or every project reads as having none', () => {
    // `loadWorkspace()` answers [] until `setWorkspace` is called — the exact
    // bug `vellum chat` shipped with until 2026-09-20.
    expect(read('bridge/skill-loader.ts')).toMatch(/loader\.setWorkspace\(\s*workspace\s*\)/);
  });

  it('and doctor prints through the fold rather than building a line itself', () => {
    const src = read('sub-commands/doctor.ts');
    expect(src).toContain("from './doctor-lines'");
    expect(src).toMatch(/lines\.push\(\s*mcpLine\(/);
    expect(src).toMatch(/lines\.push\(\s*pluginLine\(/);
    expect(src).toMatch(/lines\.push\(\s*skillsLine\(/);
    expect(src).toMatch(/lines\.push\(\s*lspLine\(/);
    expect(src).toMatch(/lines\.push\(\s*archLine\(/);
    expect(src).toMatch(/lines\.push\(\s*instructionsLine\(/);
    expect(src).toMatch(/lines\.push\(\s*\.\.\.crashLines\(/);
    // The old shapes would go green on a fold that is defined and unreachable.
    expect(src).not.toContain('connected · ');
    expect(src).not.toContain('enabled`');
    // The crash block's old shape: a count and a message, with no date.
    expect(src).not.toContain('in 7d${aside}');
    expect(src).not.toContain('from hot reloads');
  });
});

/**
 * The language server, which doctor could not see either.
 *
 * This subsystem produced three silent failures in one day: neither CLI path
 * built a host at all; the copy of TypeScript the app ships was unreachable
 * under ESM, so a project without its own got nothing; and on the desktop a
 * folder opened from the welcome screen started no server for the whole
 * session. Every one of them reaches the user the same way — `read_file`
 * appends no outline and `replace_in_file` runs no pre-flight, both because
 * the reader answers null and null means "nobody looked".
 *
 * WHICH copy answered is the fact that was wrong, so it is the fact the line
 * carries.
 */
describe('lspLine', () => {
  const base = { running: false, tsserverPath: null, workspace: '/w', failure: null };

  it('a loader that threw is not a machine with no TypeScript', () => {
    expect(lspLine({ ...base, failure: 'Cannot find module x\n  at foo' })).toContain(
      'unavailable — Cannot find module x'
    );
  });

  it('names the project’s own TypeScript when that is what answered', () => {
    const line = lspLine({
      ...base,
      running: true,
      workspace: '/w',
      tsserverPath: '/w/node_modules/typescript/lib/tsserver.js',
    });
    expect(line).toContain('ready');
    expect(line).toContain("the project's own TypeScript");
  });

  it('names the shipped copy when the project has none', () => {
    // The distinction that was broken: under ESM the app's copy could not be
    // resolved at all, and the failure looked exactly like a project without
    // TypeScript.
    const line = lspLine({
      ...base,
      running: true,
      workspace: '/w',
      tsserverPath: '/opt/vellum/node_modules/typescript/lib/tsserver.js',
    });
    expect(line).toContain('the copy that ships with Vellum');
  });

  it('says what stops working when no server could start', () => {
    // A refusal with no consequence stated is a line the reader skips.
    const line = lspLine({ ...base, running: false });
    expect(line).toMatch(/no TypeScript/i);
    expect(line).toMatch(/outline/i);
  });

  it('a sibling folder with the same prefix is not the project', () => {
    // The boundary `workspace.resolvePath` states in its own comment: `/work`
    // and `/workspace-extra` must not both pass. Without the separator a
    // second checkout beside the first is reported as the project's own.
    const line = lspLine({
      ...base,
      running: true,
      workspace: '/w',
      tsserverPath: '/w-other/node_modules/typescript/lib/tsserver.js',
    });
    expect(line).toContain('the copy that ships with Vellum');
  });

  it('a running server with no path still reads as ready', () => {
    // The generic LSP path answers for Python, Go and Rust and never sets a
    // tsserver path; claiming a copy it did not use would be worse than
    // saying less.
    const line = lspLine({ ...base, running: true });
    expect(line).toContain('ready');
    expect(line).not.toContain('TypeScript');
  });
});

/**
 * The architecture rules, which are OFF in exactly two different ways.
 *
 * `.vellum/architecture.yaml` rides in the repository and both write tools
 * read it before they propose a diff. A project that declares none and a file
 * that failed to parse both leave `config.rules` empty — and the loader's own
 * comment says why that matters: the second is a project whose rules are ALL
 * SWITCHED OFF by a typo, with the agent writing on regardless.
 *
 * The desktop hears it on a broadcast `WorkspaceSignalsListener` consumes. A
 * terminal had nowhere at all.
 */
describe('archLine', () => {
  const base = { available: true, ruleCount: 0, failure: null };

  it('a file that could not be parsed is not a project without rules', () => {
    expect(
      archLine({ ...base, failure: 'architecture.yaml could not be parsed: bad indentation (x).' })
    ).toContain('not in effect');
  });

  it('counts the rules a project declares', () => {
    expect(archLine({ ...base, ruleCount: 3 })).toContain('3 rule');
  });

  it('says plainly when a project declares none', () => {
    expect(archLine({ ...base })).toContain('no rules declared');
  });

  it('a validator that could not be built is neither of those', () => {
    // No dependency graph, or the module would not load. Reporting "no rules
    // declared" there is how doctor read a broken machine as clean.
    expect(archLine({ ...base, available: false })).toContain('unavailable');
  });
});

/**
 * The instruction cascade, which is the largest thing a request carries.
 *
 * `CLAUDE.md` / `AGENTS.md` load from four places — the user's global file,
 * every ancestor directory, the project root and a local override — and every
 * fragment rides in the CACHEABLE half of the system prompt on EVERY request.
 * Measured in this repository (2026-09-22): the project file alone is 167,868
 * characters, about **42,000 tokens**, against a shipped prompt floor of some
 * 7,600. Nothing caps it, and nothing should: silently truncating a project's
 * own instructions is the worst kind of quiet failure.
 *
 * What was missing is the MEASUREMENT. This repo's guide reached 321 KB before
 * anyone noticed, and the desktop has had an audit since
 * `lib/claudemd-summary.ts`; a terminal had nothing, and `vellum chat`'s
 * welcome card guessed with a `statSync` on two names in the root.
 */
describe('instructionsLine', () => {
  const base = { files: [], totalTokens: 0, failure: null };

  it('a loader that threw is not a project with no instructions', () => {
    expect(instructionsLine({ ...base, failure: 'ENOENT: no such file\n  at x' })).toContain(
      'unavailable — ENOENT'
    );
  });

  it('leaves a column of space, like every other row', () => {
    // `row` pads to eight and this label is the longest one there is.
    const line = instructionsLine({ ...base });
    expect(line).toMatch(/^prompt\s\s+\S/);
  });

  it('says plainly when nothing is in effect', () => {
    expect(instructionsLine({ ...base })).toContain('no instruction files in effect');
  });

  it('names the count and what it costs on every request', () => {
    const line = instructionsLine({
      files: [
        { path: 'C:/p/CLAUDE.md', source: 'project', tokens: 41967 },
        { path: 'C:/p/AGENTS.md', source: 'project', tokens: 2079 },
      ],
      totalTokens: 44046,
      failure: null,
    });
    expect(line).toContain('2 instruction files');
    expect(line).toContain('44,046');
    expect(line).toContain('every request');
  });

  it('groups digits the same everywhere, not by the machine locale', () => {
    // The same workspace should read the same on every machine.
    const line = instructionsLine({ ...base, totalTokens: 1234567, files: [
      { path: 'a', source: 'project', tokens: 1234567 },
    ] });
    expect(line).toContain('1,234,567');
  });
});

/**
 * A crash with no date reads as a crash that just happened.
 *
 * `summarizeCrashes` has computed `lastTs` per class since it was written and
 * nothing has ever shown it: it is used as a tiebreak in the sort and then
 * dropped, and `vellum doctor` prints `4×  <message>` with nothing to say
 * WHEN. The window in the line above it is seven days, which is the only hint
 * a reader gets.
 *
 * It cost this loop a measure-and-verify pass on 2026-09-22. Doctor reported
 *
 *     crash   vellum-code-dev: 4 in 7d (+17 from hot reloads, not reproducible)
 *               1×  live is not defined
 *               1×  isWorkspaceTrusted is not defined
 *
 * and both are history. `isWorkspaceTrusted` crashed on 09-19 inside
 * `out/main/index.js`, a BUILD that has been replaced since, and the import it
 * names sits at `ipc/workspace.ts:10` today. `live` crashed on 09-22 against a
 * dev-server module with no `?t=` marker, which is why `isDevReloadTransient`
 * kept it — rightly, since that rule was narrowed on purpose after dismissing
 * a real `SettingsLayout` bug. The classifier cannot read the source; a date
 * lets the reader do what the classifier cannot.
 *
 * It is the remedy the archive miner already took: "a wall is current or it is
 * history, and the count alone cannot tell them apart."
 *
 * The SOURCE rides with it because it decides how much to care: one of those
 * two was an unhandled rejection in the main process and the other was a React
 * render, and the line gave a reader no way to tell.
 */
describe('crashLines', () => {
  const day = (iso: string): number => Date.parse(iso);
  const cls = (message: string, count: number, lastTs: number, source: 'main' | 'renderer' = 'main') => ({
    message,
    count,
    lastTs,
    source,
  });

  it('says none, and still counts what it set aside', () => {
    expect(crashLines('vellum-code', { windowMs: 0, total: 0, classes: [] }, 17)).toEqual([
      'crash   vellum-code: none in 7d (+17 from hot reloads, not reproducible)',
    ]);
  });

  it('leaves the aside off when nothing was set aside', () => {
    expect(crashLines('vellum-code', { windowMs: 0, total: 0, classes: [] }, 0)).toEqual([
      'crash   vellum-code: none in 7d',
    ]);
  });

  it('dates every class and names where it came from', () => {
    const lines = crashLines(
      'vellum-code-dev',
      {
        windowMs: 0,
        total: 2,
        classes: [
          cls('isWorkspaceTrusted is not defined', 1, day('2026-09-19T00:23:57Z'), 'main'),
          cls('live is not defined', 1, day('2026-09-22T01:41:48Z'), 'renderer'),
        ],
      },
      17
    );
    expect(lines[0]).toBe(
      'crash   vellum-code-dev: 2 in 7d (+17 from hot reloads, not reproducible)'
    );
    expect(lines[1]).toContain('2026-09-19');
    expect(lines[1]).toContain('main');
    expect(lines[1]).toContain('isWorkspaceTrusted is not defined');
    expect(lines[2]).toContain('2026-09-22');
    expect(lines[2]).toContain('renderer');
  });

  it('keeps the count, which is what ranks them', () => {
    const lines = crashLines(
      'p',
      { windowMs: 0, total: 5, classes: [cls('boom', 5, day('2026-09-20T10:00:00Z'))] },
      0
    );
    expect(lines[1]).toContain('5×');
  });

  it('says undated rather than 1970 when a row carries no timestamp', () => {
    // The rule `mine-transcripts.mjs` states: zero is a date in 1970, and
    // not-measured is not measured-as-the-epoch.
    const lines = crashLines('p', { windowMs: 0, total: 1, classes: [cls('boom', 1, 0)] }, 0);
    expect(lines[1]).toContain('undated');
    expect(lines[1]).not.toContain('1970');
  });

  it('trims a message that would run past the column', () => {
    const long = 'x'.repeat(200);
    const lines = crashLines('p', { windowMs: 0, total: 1, classes: [cls(long, 1, day('2026-09-20T10:00:00Z'))] }, 0);
    expect(lines[1]!.length).toBeLessThan(140);
  });
});
