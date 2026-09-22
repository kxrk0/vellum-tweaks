import os from 'node:os';
import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() } }));
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs/promises';
import { writeToFileTool } from '../../main/tools/file-ops';
import { WorkspaceService } from '../../main/workspace/service';
import { FileStateTracker } from '../../main/agent/file-state-tracker';
import type { ToolContext } from '../../main/tools/types';
import { stripComments } from '../../shared/strip-comments';

/** Line endings as values — a Windows checkout is CRLF and every source
 *  gate here matches against LF. */
const CRLF = String.fromCharCode(13, 10);
const LF = String.fromCharCode(10);

/**
 * The object literals a constructor is actually handed in `src`.
 *
 * The argument is a literal OR the identifier of one: the REPL builds
 * `const agentDeps = { … }` and calls `new Agent(agentDeps)`, so a matcher
 * that knows only the inline form finds no object at all and reports every
 * dep missing. Comments are stripped by the caller, because the paragraph
 * above a call names the symbol a gate is looking for.
 */
function literalsIn(src: string, ctorName: string): string[] {
  const closed = (open: number): string => {
    let depth = 0;
    for (let i = open; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}' && --depth === 0) return src.slice(open, i + 1);
    }
    return '';
  };
  const CALL = new RegExp(
    '(?:new\\s+' + ctorName + '\\(|\\.updateDeps\\()\\s*([A-Za-z_$][\\w$]*|\\{)',
    'g'
  );
  const DECL = new RegExp(
    '\\bconst\\s+([A-Za-z_$][\\w$]*)[^=\\n]*=\\s*\\{',
    'g'
  );
  const out: string[] = [];
  for (const m of src.matchAll(CALL)) {
    if (m[1] === '{') {
      out.push(closed(m.index! + m[0].length - 1));
      continue;
    }
    for (const d of src.matchAll(DECL)) {
      if (d[1] === m[1]) out.push(closed(d.index! + d[0].length - 1));
    }
  }
  return out;
}


/**
 * The read-before-edit invariant, in the process that did not have it.
 *
 * CLAUDE.md states it without qualification: "Both write tools call
 * `ctx.fileStateTracker.hasBeenRead(path)`; if the file wasn't read first,
 * returns `isError: true` with a refusal message. This stops the model from
 * guessing at file contents."
 *
 * `ToolContext.fileStateTracker` is optional and the gate reads
 * `ctx.fileStateTracker && !ctx.fileStateTracker.hasBeenRead(…)` — so an
 * absent tracker does not fail loudly, it makes the whole invariant a no-op.
 * Neither CLI path built one: not `bridge/agent-bridge.ts` (the interactive
 * REPL) and not `sub-commands/task.ts`, whose `agentDeps` is nine keys with no
 * tracker among them. Both shipped that way.
 *
 * `npm run eval` drives `vellum task`. So every baseline in `evals/BASELINE.md`
 * was measured against a harness missing one of the properties the desktop app
 * is documented as having — including the partial-read gate, which exists
 * because a windowed read satisfied `hasBeenRead` and a whole-file write then
 * destroyed the 1,800 lines the model had never seen.
 *
 * Two tests, because they fail in different ways. The first shows the gate
 * only works when a tracker is present; the second is the one that would have
 * caught this, and it walks the CLI's own source.
 */

describe('the gate without a tracker', () => {
  const ctxWith = async (tracker?: FileStateTracker) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-rbe-'));
    const ws = new WorkspaceService();
    ws.setRoot(dir);
    await fs.writeFile(path.join(dir, 'app.ts'), 'the original content\n', 'utf-8');
    return {
      dir,
      ctx: {
        workspace: ws,
        ...(tracker ? { fileStateTracker: tracker } : {}),
        signal: new AbortController().signal,
        mainWindow: null,
        requestDiffApproval: async (r: { proposed: string }) => ({
          decision: 'apply' as const,
          content: r.proposed,
        }),
      } as unknown as ToolContext,
    };
  };

  it('refuses an unread overwrite when a tracker is there', async () => {
    const { ctx, dir } = await ctxWith(new FileStateTracker());
    const r = await writeToFileTool.execute({ path: 'app.ts', content: 'clobbered' }, ctx);
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/read/i);
    // And nothing was written.
    expect(await fs.readFile(path.join(dir, 'app.ts'), 'utf-8')).toContain('original');
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('is silently absent when there is none — which is what the CLI shipped', async () => {
    const { ctx, dir } = await ctxWith(undefined);
    const r = await writeToFileTool.execute({ path: 'app.ts', content: 'clobbered' }, ctx);
    // Not refused: the write reaches the diff stage and lands.
    expect(r.content).not.toMatch(/read .*first|has not been read/i);
    expect(await fs.readFile(path.join(dir, 'app.ts'), 'utf-8')).toBe('clobbered');
    await fs.rm(dir, { recursive: true, force: true });
  });
});

/**
 * The shape `task.ts` hands the Compactor, constructed for real.
 *
 * The source gate below can see that the key is passed; it cannot see whether
 * the object satisfies `CompactDeps`. `task.ts` reaches the module through
 * `await import(srcUrl(...))`, which is untyped, so a wrong shape would throw
 * at construction, land in that path's catch, and leave the run uncompacted
 * with the gate still green. This builds the same object against the real
 * class instead.
 */
describe('the compactor the CLI hands its agent', () => {
  it('constructs from the deps task.ts passes, and answers', async () => {
    const { Compactor } = await import('../../main/agent/compactor');
    const { Agent } = await import('../../main/agent/agent');
    const { MODES } = await import('../../main/agent/modes');
    const { WorkspaceService } = await import('../../main/workspace/service');

    const workspace = new WorkspaceService();
    const provider = { id: 'anthropic', displayName: 'Stub', models: [], stream: () => ({}) };
    const mode = MODES.agent;

    const agent = new Agent({
      provider: provider as never,
      apiKey: 'k',
      model: 'm',
      mode,
      tools: [],
      workspace,
      mainWindow: null,
    } as never);

    const compactor = new Compactor({
      agent,
      summariser: async () => ({ provider: provider as never, model: 'm', apiKey: 'k' }),
      mainWindow: null as never,
      mode: () => mode,
      workspace,
      fileStateTracker: new FileStateTracker(),
    });

    // An empty history is nowhere near the threshold; what matters is that the
    // call the agent loop makes every iteration answers instead of throwing.
    expect(compactor.shouldAutoCompact()).toBe(false);
    // The other call the loop makes every iteration.
    expect(compactor.maybePrunePass()).toBe(false);
  });
});

describe('every Agent the CLI builds', () => {
  const files: string[] = [];
  (function walk(dir: string): void {
    for (const e of readdirSync(dir)) {
      const p = join(dir, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith('.ts') && !p.endsWith('.test.ts')) files.push(p);
    }
  })(join(process.cwd(), 'src', 'cli'));

  /**
   * The object literal a constructor is actually handed.
   *
   * Grepping the FILE for the key is theatre: the declaration and the comment
   * explaining it both survive deleting the deps entry, so the gate stays
   * green while the tracker reaches nobody. Mutation said so — three wiring
   * mutants walked straight through the first version of this test.
   *
   * Either the argument is the literal (`new Compactor({ … })`) or it is an
   * identifier whose `const` declaration holds it. Both resolve to a brace
   * range, and the range is what gets searched.
   */
  const braceRange = (src: string, open: number): string => {
    let depth = 0;
    for (let i = open; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}' && --depth === 0) return src.slice(open, i + 1);
    }
    return '';
  };

  /** Where `const <name> ... = {` opens its object, or -1. */
  const declarationBrace = (src: string, name: string): number => {
    for (const m of src.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)[^=\n]*=\s*\{/g)) {
      if (m[1] === name) return m.index! + m[0].length - 1;
    }
    return -1;
  };

  const argumentObjects = (src: string, ctor: RegExp): string[] => {
    const out: string[] = [];
    for (const m of src.matchAll(ctor)) {
      const after = m.index! + m[0].length;
      const arg = src.slice(after).match(/^\s*([A-Za-z_$][\w$]*|\{)/);
      if (!arg) continue;
      if (arg[1] === '{') {
        out.push(braceRange(src, after + arg[0].length - 1));
        continue;
      }
      const open = declarationBrace(src, arg[1]!);
      if (open < 0) continue;
      out.push(braceRange(src, open));
    }
    return out;
  };

  /**
   * Comments out, then a plain property search.
   *
   * Two weaker rules failed here in turn. Searching the object's text let
   * a COMMENT inside it stand in for the property, so deleting the deps
   * line left the gate green. Requiring the key at the START OF A LINE
   * then missed `agent.updateDeps({ skillLoader: () => skillLoader })`,
   * which is one line — and that miss is what reported `task.ts` bare and
   * got a second skill loader added to a file that already had one.
   * Stripping comments removes the loophole at its root and leaves the
   * rule simple enough to be right.
   */

  const missing = (ctor: RegExp, key = 'fileStateTracker'): string[] => {
    const bare: string[] = [];
    // `[,:}]`, not `[,:]`: a shorthand key can END the object, as in
    // `agent.updateDeps({ compactor })`. Requiring a comma or a colon
    // after it reports a dependency as missing that is passed right
    // there — the second time in one session that a key sitting before
    // a closing brace has slipped past a pattern.
    const wanted = new RegExp('\\b' + key + '\\s*[,:}]');
    for (const f of files) {
      const src = readFileSync(f, 'utf-8').replace(/\r\n/g, '\n');
      // A dep can arrive after construction: `task.ts` attaches its skill
      // loader with `agent.updateDeps({ skillLoader })` fifty lines below
      // the literal. What an Agent is HANDED is the literal plus every
      // later patch.
      const later = argumentObjects(src, /\.updateDeps\(/g).map(stripComments);
      for (const obj of argumentObjects(src, ctor)) {
        if (wanted.test(stripComments(obj)) || later.some((o) => wanted.test(o))) continue;
        bare.push(f.split(/[\\\/]/).slice(-2).join('/'));
      }
    }
    return bare;
  };

  it('is given a file-state tracker, or the invariant is a no-op there', () => {
    const bare = missing(/new Agent\(/g);
    expect(bare, `CLI agents with no file-state tracker: ${bare.join(', ')}`).toEqual([]);
  });

  /**
   * Redaction is ON by default and the CLI had none.
   *
   * `PrivacySettings.redactSecrets` defaults to true, and `agent.ts` guards
   * the whole redaction step behind `if (this.deps.privacy)` — so an absent
   * PrivacyManager does not turn redaction off, it removes it. The desktop
   * strips `sk-…`, `sk-ant-…`, `AKIA…`, `ghp_…`, `glpat-…`, private keys and
   * env-var values out of every outbound prompt; both CLI paths sent the file
   * bytes as they were. `vellum serve` is the network-reachable one.
   */
  it('is given a privacy manager, or nothing redacts what leaves the machine', () => {
    const bare = missing(/new Agent\(/g, 'privacy');
    expect(bare, `CLI agents with no redaction: ${bare.join(', ')}`).toEqual([]);
  });

  /**
   * `ToolContext.lsp` is read by exactly two tools, and both are the ones a
   * terminal needs MOST.
   *
   * `read_file` appends the file's outline when the 500-line budget cuts it —
   * the thing that makes the cut affordable — and `replace_in_file` runs
   * `previewDiagnostics` before it proposes a diff, which is the errors an
   * edit would INTRODUCE. On the desktop a missed type error still reaches
   * the user through Monaco's markers, the build watcher and the diagnostics
   * panel; in a terminal the tool result is the only channel there is, and
   * `vellum task` is one-shot, so nothing looks afterwards at all.
   *
   * `lsp` was set in exactly one place — `main/index.ts` — and `src/cli`
   * named `LspHost` nowhere but in a stale comment. The same optional-dep
   * asymmetry met for `fileStateTracker`, `skillLoader`, `privacy`,
   * `sessions`, `secrets`, `hooks` and `orgPolicy`: absent does not mean the
   * feature is off, it means it was removed.
   */
  it('is given a language server, or the outline and the pre-flight are gone', () => {
    const bare = missing(/new Agent\(/g, 'lsp');
    expect(bare, `CLI agents with no language server: ${bare.join(', ')}`).toEqual([]);
  });

  /**
   * `.vellum/architecture.yaml` travels in the repository, and in a terminal
   * it did nothing.
   *
   * Both write tools read `ctx.architectureValidator` and an absent one is not
   * "no rules declared" — it removes the check: `write_to_file` and
   * `replace_in_file` each compute `violations` only when it is there, and the
   * note built from them is the ONLY way the model hears that a write breaks
   * the project's own layering. The desktop also puts them in the diff
   * overlay; the tool result is all a terminal has.
   *
   * `architectureValidator` was set in exactly one place — `ipc/chat.ts` —
   * while `src/cli` already builds every part it needs: the workspace service,
   * the dependency graph store, and a stub window for the loader. The same
   * optional-dep asymmetry met for `fileStateTracker`, `skillLoader`,
   * `privacy`, `sessions`, `secrets`, `hooks`, `orgPolicy` and `lsp`.
   */
  it('is given an architecture validator, or the project\u2019s own rules do not apply', () => {
    const bare = missing(/new Agent\(/g, 'architectureValidator');
    expect(bare, `CLI agents with no architecture rules: ${bare.join(', ')}`).toEqual([]);
  });

  /**
   * `bridge/agent-bridge.ts` builds a `SkillLoader`, calls `loadAll()` on it,
   * and hands it to `/skills` — and never to the Agent. So the one place it
   * reaches, `AgentDeps.skillLoader`, was undefined: `run_skill` answered
   * "Skills are not available in this session", the write gate matched against
   * an empty list, a skill's declared tools never reached the model, and its
   * turn-end checks never ran. `/skills` listed them the whole time.
   *
   * The precedent for the other choice is in `NON_CLI_TOOL_NAMES`: `search_code`
   * was REMOVED from the CLI because nothing there builds a vector store, so
   * the tool cost definition tokens on every run and could only answer
   * "unavailable". This is the opposite case — the subsystem is built, loaded
   * and already shown to the user. One line from working is not the same as a
   * tool that cannot work.
   */
  it('is given a skill loader, or run_skill can only refuse', () => {
    const bare = missing(/new Agent\(/g, 'skillLoader');
    expect(bare, `CLI agents with no skill loader: ${bare.join(', ')}`).toEqual([]);
  });

  /**
   * The project's own instructions, in the process that never read them.
   *
   * `AgentDeps.claudemd` is what puts the CLAUDE.md / AGENTS.md cascade into
   * the system prompt (`agent.ts` reads `this.deps.claudemd?.getCached()`).
   * Neither CLI path had one — while `sub-commands/chat.ts` printed
   * `loaded: CLAUDE.md (48KB)` on the welcome card from a bare `statSync`,
   * and `/init` scaffolded an AGENTS.md whose own text says "Code (and
   * friends) read this on every turn, alongside CLAUDE.md".
   *
   * Told it was loaded, offered a way to write one, and never read.
   */
  it('is given the CLAUDE.md cascade, or the welcome card is lying', () => {
    const bare = missing(/new Agent\(/g, 'claudemd');
    expect(bare, `CLI agents with no CLAUDE.md loader: ${bare.join(', ')}`).toEqual([]);
  });

  /**
   * The rules `vellum init` tells the user to write.
   *
   * `init.ts` scaffolds `.vellum/rules/` with a README whose first line reads
   * "Path-scoped rules the agent picks up via the system prompt." Nothing in
   * the CLI constructed a `RulesLoader`, so nothing picked them up — the same
   * shape as the CLAUDE.md cascade, and from the same command.
   *
   * (`.vellum/taste.md`, scaffolded by the same `init`, is read straight off
   * disk by `agent.ts` from `workspaceRoot` and needs no dep. That promise was
   * already kept.)
   */
  /**
   * Compaction is not a feature of the desktop app; it is how a run survives
   * its own transcript.
   *
   * `agent.ts` reaches for it twice per iteration through optional chaining —
   * `this.deps.compactor?.maybePrunePass?.()` and
   * `this.deps.compactor?.shouldAutoCompact()` — so an absent one is not an
   * error, it is silence: no tier-1 prune of stale tool bodies at 60% or 20k,
   * and no auto-compact at 75%. A task long enough to need it instead fills
   * the window and the provider refuses the request.
   *
   * The REPL wires one. `vellum task` did not — the single-shot path, the one
   * a user scripts and the one `npm run eval` drives, so every number in
   * `evals/BASELINE.md` was measured on a harness that could not compact.
   */
  /**
   * And so is the child it dispatches.
   *
   * `SubagentManager` is handed `() => agentDeps` — a closure over the SAME
   * object, read when a `new_task` child is born. Putting the compactor only
   * on the parent (`agent.updateDeps`) leaves every child unable to compact,
   * which is the half that matters most: a child is dispatched precisely
   * because the work is large.
   *
   * This covers the shape that CLOSES OVER a deps object. The REPL's manager
   * takes a factory that REBUILDS the deps from scratch on every dispatch, so
   * its children carry only what that literal names — no tracker, no privacy
   * manager, no CLAUDE.md, no compactor. The desktop's factory is the same
   * shape and is missing the tracker and the compactor too. That is a finding
   * of its own and not this gate's subject.
   */
  it('puts it on the object the subagent manager closes over', () => {
    const bare: string[] = [];
    for (const f of files) {
      const src = stripComments(readFileSync(f, 'utf-8').replace(/\r\n/g, '\n'));
      const closure = /new\s+[\w.]*SubagentManager\(\s*\(\)\s*=>\s*([A-Za-z_$][\w$]*)/.exec(src);
      if (!closure) continue;
      const deps = closure[1]!;
      const assigned = new RegExp(
        `${deps}(?:\\s+as[^)]*\\))?\\s*\\[\\s*'compactor'\\s*\\]\\s*=`
      );
      const inLiteral = new RegExp(`\\bcompactor\\s*[,:}]`);
      const literal = argumentObjects(src, /new Agent\(/g).join('\n');
      if (!assigned.test(src) && !inLiteral.test(literal)) {
        bare.push(f.split(/[\\\\/]/).slice(-2).join('/'));
      }
    }
    expect(bare, `CLI subagent deps with no compactor: ${bare.join(', ')}`).toEqual([]);
  });

  /**
   * The brake is on the attended path and not on the scripted one.
   *
   * `agent.ts` reads `if (this.deps.spendManager) { await
   * assertNotBlocked(); }` — so an absent manager is not "no limit
   * configured", it is no limit ENFORCED, the same asymmetry as the
   * file-state tracker and the privacy manager above. `vellum chat` builds
   * one; `vellum task` did not, and that is the path a user scripts, a cron
   * drives and `npm run eval` runs in a loop. A daily budget the user set
   * held in the session they were sitting in front of and nowhere else.
   *
   * It is paired with the audit log on purpose: `SpendManager` reads that log
   * for its usage rollups, so a manager wired without one sees no spend and
   * would never block — a brake with nothing connected to it, which is worse
   * than an absent brake because it looks like a limit.
   */
  /**
   * The interactive path gets it; the one-shot path deliberately does not.
   *
   * `GitConnectionService.snapshot()` is SYNC and answers `null` on a cold
   * cache, kicking one background probe — by design, so it never shells on
   * the prompt's critical path. Its own doc says the first turn of a session
   * may go without the section and every later one has it. `vellum chat` is
   * many turns, so that is free. `vellum task` is ONE, so it would get
   * nothing unless the probe were awaited during setup — measured at 804ms
   * against this repository, paid on every one-shot run and on all sixteen
   * eval tasks, to serve the minority of them that touch git at all. The
   * wrong trade, so the REPL has it and `task.ts` is named here rather than
   * left looking like an oversight.
   */
  /**
   * The user's own veto, on both paths.
   *
   * `agent.ts` awaits `this.deps.hooks?.fire('PreToolUse', ...)` and returns
   * the tool call blocked when a hook says so — so an absent manager is not
   * "no hooks configured", it is a configured hook that never fires. That is
   * the spend-limit shape again, and again the attended path had it while the
   * scripted one did not: `vellum chat` builds a HookManager, `vellum task`
   * did not, and a `PreToolUse` rule a user wrote to keep the agent away from
   * something was enforced only while they were watching.
   *
   * Nothing argues against it here the way 804ms argued against the git
   * probe: the constructor is a path join and `load()` is one small JSON read
   * that fails soft to an empty list.
   */
  /**
   * The servers the CLI's own `vellum mcp add` writes.
   *
   * `agent.ts` builds the model's tool list as
   * `[...deps.tools, ...mcpTools, ...activeSkillTools()]`, and `mcpTools` is
   * `this.deps.mcp ? this.deps.mcp.listTools().map(…) : []` — so an absent
   * manager is not "no servers configured", it is every configured server
   * silently missing from the list. `vellum chat` builds one and starts it;
   * `vellum task` did not, so a server the user added with this CLI's own
   * sub-command was invisible on the one-shot path.
   *
   * Cost, measured on a machine with no servers: constructor 0ms, loadConfig
   * 2ms, `startAll` 0ms — it only starts entries whose config is enabled, so
   * an empty map is a no-op. A user WITH servers pays the spawn they asked
   * for by configuring them. Nothing here is the unconditional 804ms that
   * kept the git probe off this path.
   */
  it('is given the MCP manager, or a configured server is invisible', () => {
    const bare = missing(/new Agent\(/g, 'mcp');
    expect(bare, `CLI agents blind to their MCP servers: ${bare.join(', ')}`).toEqual([]);
  });

  it('is given the hook manager, or a configured veto never fires', () => {
    const bare = missing(/new Agent\(/g, 'hooks');
    expect(bare, `CLI agents that ignore the user's hooks: ${bare.join(', ')}`).toEqual([]);
  });

  /**
   * And bound to the workspace, because that is where a hook's command runs.
   *
   * `HookManager` defaults a hook's cwd to `this.workspaceRoot ?? process.cwd()`.
   * `main/index.ts` calls `setWorkspace` at boot and again on every workspace
   * change; neither CLI path called it at all, so `vellum task --workspace X`
   * ran the user's `npm run lint` hook in the directory the command was
   * LAUNCHED from rather than the one the agent was editing.
   */
  /**
   * Every file that BUILDS one of these also binds it to the workspace.
   *
   * Matched on the IDENTIFIER the thing was assigned to, not on a variable
   * name: `task.ts` calls its hook manager `hooks` and the REPL calls it
   * `hookManager`, and a bare `.setWorkspace(` would be satisfied by the
   * rules loader sitting three lines away.
   *
   * The ASSIGNMENT, not the declaration: both hosts declare the variable as
   * null on an earlier line and assign inside a try, so a `(?:const|let)`
   * anchor matched neither and an early version returned true for every file.
   * Mutation caught that by deleting a binding and staying green.
   */
  /** Wide enough for a try/catch and a comment, far short of a later rebind. */
  const BIND_WINDOW_LINES = 10;

  const unboundBuilders = (ctor: RegExp): string[] => {
    const named = new RegExp('(\\w+)\\s*=\\s*new\\s+(?:' + ctor.source + ')\\(');
    const out: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      const built = named.exec(src);
      if (!built) continue;
      const id = built[1]!;
      // The bind that goes WITH the construction, not any bind anywhere in
      // the file. `agent-bridge.ts` also rebinds its memory store 344 lines
      // later, inside `setWorkspaceRoot` — a mid-session switch, which says
      // nothing about whether the store was pointed anywhere when it was
      // built. Read whole-file, deleting the initial bind left the gate green
      // (mutation found it); every real initial bind here sits within five
      // lines of its assignment.
      const after = src.slice(built.index).split('\n').slice(0, BIND_WINDOW_LINES).join('\n');
      // Plain substring, not a built regex: an earlier version interpolated
      // the name into a template literal and the escapes collapsed into
      // `/hookManager??.setWorkspace(/`, which throws. Nothing here wants one.
      const bound =
        after.includes(`${id}.setWorkspace(`) || after.includes(`${id}?.setWorkspace(`);
      if (!bound) out.push(f.split(/[\\/]/).slice(-2).join('/'));
    }
    return out;
  };

  /** How many CLI files build one at all — a gate over zero files passes. */
  const builderCount = (ctor: RegExp): number =>
    files.filter((f) => new RegExp('new\\s+(?:' + ctor.source + ')\\(').test(readFileSync(f, 'utf8')))
      .length;

  const HOOK_CTOR = /HookManagerClass|hookMod\.HookManager/;

  it('binds every CLI hook manager to the workspace', () => {
    expect(builderCount(HOOK_CTOR)).toBeGreaterThan(0);
    expect(
      unboundBuilders(HOOK_CTOR),
      'CLI hook managers whose commands run in the launch directory'
    ).toEqual([]);
  });

  /**
   * The project notes the user saved, on the path nobody is watching.
   *
   * `agent.ts` reads `if (this.deps.memory && !this.memoryDigest)` once a
   * session and puts the digest in the CACHEABLE half of the system prompt.
   * An absent store is not "no memories saved" — it is every memory the user
   * wrote invisible, which is the same asymmetry as the rules loader and the
   * CLAUDE.md cascade, from the same command. `vellum chat` has built one all
   * along and shows them through `/list-memory`; `vellum task` had none, so a
   * note saved in the REPL was gone the moment a script ran in the same
   * folder.
   *
   * It costs one `readFile` of a capped `MEMORY.md`, once per session — not
   * the unconditional 804ms that kept the git probe off this path.
   */
  it('is given the memory store, or the notes the user saved are invisible', () => {
    const bare = missing(/new Agent\(/g, 'memory');
    expect(bare, `CLI agents that cannot see this project's memory: ${bare.join(', ')}`).toEqual(
      []
    );
  });

  /**
   * And bound, because the workspace IS the directory.
   *
   * `MemoryStore.memoryDir()` hashes `workspaceRoot` into the path, so an
   * unbound store reads and writes `projects/no-workspace/memory` — a second,
   * empty store that looks exactly like having no notes. The REPL binds its
   * own; a wiring that skipped this would have `vellum task` reading a
   * different folder from the one `vellum chat` writes.
   */
  const MEMORY_CTOR = /MemoryStoreClass|memMod\.MemoryStore/;

  it('binds every CLI memory store to the workspace', () => {
    expect(builderCount(MEMORY_CTOR)).toBeGreaterThan(0);
    expect(
      unboundBuilders(MEMORY_CTOR),
      'CLI memory stores reading the no-workspace folder'
    ).toEqual([]);
  });

  /**
   * The project's own skills, in the session that lists them.
   *
   * `SkillLoader.loadWorkspace()` opens `${workspaceRoot}/.vellum/skills` and
   * returns `[]` when `workspaceRoot` is null — which is what it starts as,
   * since only `setWorkspace` ever sets it. `vellum task` binds its loader on
   * the line after it builds it; the REPL never did, so `vellum chat` saw
   * built-in and user skills and none of the project's, while `/skills`
   * listed exactly that and looked complete. Measured against the real
   * loader: unbound 0 workspace skills, bound 1 — the one in the folder.
   */
  const SKILL_CTOR = /SkillLoaderClass|skillMod\.SkillLoader/;

  it('binds every CLI skill loader to the workspace', () => {
    expect(builderCount(SKILL_CTOR)).toBeGreaterThan(0);
    expect(
      unboundBuilders(SKILL_CTOR),
      'CLI skill loaders that cannot see the project\'s own skills'
    ).toEqual([]);
  });

  /**
   * And a switch is a rebind, for everything the switch can move.
   *
   * `/workspace <path>` reaches `AgentBridge.setWorkspaceRoot`, which moved
   * the root, the memory store, the snapshots and the recipes — and left the
   * path-scoped rules, the hooks, the CLAUDE.md cascade and the skills
   * pointing at the folder the session STARTED in. The desktop has no such
   * gap: `main/index.ts` overrides `workspace.setRoot` and rebinds all of
   * them there, which is the list this is measured against.
   *
   * Stated as a property rather than a list, so it keeps up: anything the
   * file binds to a workspace at construction has to be re-bound on a
   * switch. `claudemd` is included by its own verb — `watch(root)` loads and
   * starts the watcher in one call, the same one the desktop uses.
   */
  it('rebinds every workspace-scoped subsystem when the root moves', () => {
    const src = readFileSync(
      files.find((f) => f.endsWith('agent-bridge.ts'))!,
      'utf8'
    ).replace(/\r\n/g, '\n');

    const open = src.indexOf('setWorkspaceRoot: (absPath)');
    expect(open, 'the REPL no longer has a workspace switch').toBeGreaterThan(0);
    const body = braceRange(src, src.indexOf('{', open));
    const outside = src.slice(0, open) + src.slice(open + body.length);

    // Whatever this file points at a workspace, by either verb.
    const bound = new Set<string>();
    for (const m of outside.matchAll(/\b(\w+)\??\.(?:setWorkspace|watch)\(/g)) {
      const id = m[1]!;
      // `workspace` itself is the thing being moved, not a follower of it.
      if (id !== 'workspace') bound.add(id);
    }
    expect(bound.size, 'nothing in the REPL is workspace-scoped any more').toBeGreaterThan(3);

    // Re-bound with a BINDING verb, not merely mentioned. Written as "the
    // name appears in the body", dropping `skillLoader?.setWorkspace(absPath)`
    // stayed green because the `loadAll()` on the next line still named it —
    // a reload of a loader still pointing at the old folder, which is the bug
    // wearing the fix's clothes. Mutation found it.
    const stale = [...bound].filter(
      (id) => !new RegExp('\\b' + id + '\\??\\.(?:setWorkspace|watch)\\(').test(body)
    );
    expect(
      stale.sort(),
      'left on the old root after /workspace: ' + stale.sort().join(', ')
    ).toEqual([]);
  });

  /**
   * The hidden middle of an overflowing tool result.
   *
   * `agent.ts` reads
   * `store ? (await store.bound(…)).content : truncateToolOutput(r.content)`
   * — so an absent store is not "no overflow handling", it is trimming with
   * nothing kept. A 500 KB build log comes back as head and tail and the part
   * that matters is gone for good, on the two paths where a build log is most
   * likely: a scripted run and a long REPL session.
   *
   * It costs nothing until something overflows: `bound()` returns the content
   * untouched when it fits, and writes a file only when trimming would
   * actually remove something.
   */
  it('is given the tool-output store, or an overflow is lost rather than parked', () => {
    const bare = missing(/new Agent\(/g, 'toolOutputStore');
    expect(bare, `CLI agents that discard overflowing output: ${bare.join(', ')}`).toEqual([]);
  });

  /**
   * And the mount, or the file it parks is unreachable.
   *
   * The preview says `read_file "//tool-output/<file>"`, and that path
   * resolves ONLY through `WorkspaceService.setManagedReadDir`. Saving
   * without registering it is worse than not saving: the model is told to
   * read a file it cannot open.
   */
  it('registers the mount wherever it builds a store', () => {
    const built = files.filter((f) =>
      /ToolOutputStore\.default\(\)|new\s+\w*ToolOutputStore\(/.test(
        stripComments(readFileSync(f, 'utf8'))
      )
    );
    expect(built.length, 'no CLI path builds a tool-output store').toBeGreaterThan(0);
    const unmounted = built.filter(
      (f) => !/setManagedReadDir\(/.test(stripComments(readFileSync(f, 'utf8')))
    );
    expect(
      unmounted.map((f) => f.split(/[\\/]/).slice(-2).join('/')),
      'CLI stores whose parked output cannot be read back'
    ).toEqual([]);
  });

  /**
   * Which tools fail HERE, and the line that says so.
   *
   * `hints()` turns a fault rate past 30% into a system-prompt line naming
   * the shape the tool keeps hitting — its own doc argues the rate alone
   * teaches a model to hesitate, while the shape teaches it to stop writing
   * the thing that fails. Both halves reach the model only through
   * `deps.toolHints`, and nothing accumulates without `deps.toolMetrics`, so
   * the CLI adapted to no workspace at all. The eval harness drives
   * `vellum task`, which means the feature was never once measured.
   *
   * Cheap: `record()` is in-memory and the constructor is one small JSON
   * read. The cost that matters is the flush, below.
   */
  it('is given the tool-metrics recorder, or nothing is learned here', () => {
    const bare = missing(/new Agent\(/g, 'toolMetrics');
    expect(bare, `CLI agents that record no tool reliability: ${bare.join(', ')}`).toEqual([]);
  });

  it('is given the hints, or what it learned never reaches the model', () => {
    const bare = missing(/new Agent\(/g, 'toolHints');
    expect(bare, `CLI agents whose prompt carries no reliability line: ${bare.join(', ')}`).toEqual(
      []
    );

    // And asked about THIS model. `hints(root, model)` prefers the model's
    // own record over the pooled one, and a lambda that drops the argument
    // silently downgrades every hint to the pool — the CLI runs ten models in
    // rotation, which is exactly when that distinction is the whole value.
    for (const f of files.filter((x) => /toolHints:/.test(stripComments(readFileSync(x, 'utf8'))))) {
      expect(
        stripComments(readFileSync(f, 'utf8')),
        `${f.split(/[\\/]/).slice(-2).join('/')} asks for pooled hints, not this model's`
      ).toMatch(/toolHints:\s*\(model[^)]*\)\s*=>[^\n]*\bmodel\b/);
    }
  });

  /**
   * And the one-shot path writes them down before it goes.
   *
   * The flush is debounced 2s and the timer is unref'd, which is right for a
   * window and fatal for a command: measured in a child process, ten
   * recorded calls and a drained loop wrote NO file. Without this, wiring the
   * recorder into `vellum task` would record and discard on every run, and
   * the hints would never accumulate.
   */
  it('flushes the metrics on the path that ends', () => {
    const src = stripComments(
      readFileSync(
        files.find((f) => f.endsWith('task.ts') && f.includes('sub-commands'))!,
        'utf8'
      )
    );
    expect(src, 'vellum task records metrics it never writes down').toMatch(
      /toolMetrics\??\.flush\(\)/
    );
  });

  /**
   * Where regressions cluster, on the turn that has not found its footing.
   *
   * `churn` is one of the repo-wide ORIENTATION signals, and
   * `buildVolatileContext` drops them the moment a working set exists — so
   * they earn their tokens on the FIRST turn and then stop. That makes them
   * worth most exactly where the CLI had none.
   *
   * Both paths get it, by different routes, and the difference is the whole
   * reason `warmChurn` exists. `churnSummary` is sync and answers `[]` cold,
   * kicking a background refresh: right for the REPL, where turn two has it,
   * and permanently empty on a one-shot run, which reads as "this repository
   * has no churn". Measured on this repository, the refresh lands in 164ms —
   * an order below the 804ms that kept the git connection probe off that
   * path.
   */
  it('is given the churn signal, or the first turn has no orientation', () => {
    const bare = missing(/new Agent\(/g, 'churn');
    expect(bare, `CLI agents with no churn section: ${bare.join(', ')}`).toEqual([]);

    // And the closure has to ASK. A `churn: () => []` satisfies the key and
    // sends an empty section forever, which is the failure this whole entry
    // is about wearing the fix's clothes — mutation walked exactly that
    // through the version above.
    // Only the hosts that build an Agent: `brain.ts` has a `churn` of its
    // own — `BrainDeps.churn`, a different contract with a different source —
    // and it is not what this is about.
    const agentHosts = files.filter((x) => {
      const src = stripComments(readFileSync(x, 'utf8'));
      return /new Agent\(/.test(src) && /churn:/.test(src);
    });
    expect(agentHosts.length, 'no CLI host passes a churn closure at all').toBeGreaterThan(0);
    for (const f of agentHosts) {
      expect(
        stripComments(readFileSync(f, 'utf8')),
        `${f.split(/[\\/]/).slice(-2).join('/')} passes a churn closure that asks nothing`
      ).toMatch(/churn:\s*\(\)\s*=>[\s\S]{0,160}?(churnSummary\(|churnLines)/);
    }
  });

  it('warms it on the one-shot path, where there is no second turn', () => {
    const src = stripComments(
      readFileSync(
        files.find((f) => f.endsWith('task.ts') && f.includes('sub-commands'))!,
        'utf8'
      )
    );
    expect(src, 'vellum task sends a churn section that is always empty').toMatch(
      /await\s+\w+\.warmChurn\(/
    );
  });

  /**
   * The repository's load-bearing walls, and the graph underneath them.
   *
   * `coreFiles` is in-degree over the import graph — "start here" without a
   * symbol map's token cost — and `dependencyGraph` is what answers
   * `dependents(path)` when `buildWorkingSet` asks which files a change
   * reaches. Both are orientation, both are dropped once a working set
   * exists, and neither CLI path had either.
   *
   * The build is the cost, and it scales with the project rather than being
   * a flat toll. Measured: 4 files build in 2ms and yield NO core files — a
   * small project pays nothing and is told nothing — while this repository's
   * 1,379 files build in 399ms and yield 8 lines. Every eval fixture is the
   * first case; a repository worth orienting in is the second, where 400ms
   * against a multi-second turn is noise.
   *
   * No watcher on either path. `DependencyGraphStore.watch()` is a separate
   * call from `build()`, so the store is usable without opening a handle —
   * which is the difference between a command that can exit and one that
   * cannot.
   */
  it('is given the core files, or the first turn has no structural centre', () => {
    const bare = missing(/new Agent\(/g, 'coreFiles');
    expect(bare, `CLI agents with no core-files section: ${bare.join(', ')}`).toEqual([]);

    // And the closure has to ASK — `coreFiles: () => []` satisfies the key
    // and sends an empty section forever, which mutation walked through the
    // version above.
    for (const f of files.filter((x) => {
      const src = stripComments(readFileSync(x, 'utf8'));
      return /new Agent\(/.test(src) && /coreFiles:/.test(src);
    })) {
      expect(
        stripComments(readFileSync(f, 'utf8')),
        `${f.split(/[\\/]/).slice(-2).join('/')} passes a coreFiles closure that asks nothing`
      ).toMatch(/coreFiles:\s*\(\)\s*=>[\s\S]{0,80}?\.coreFiles\(/);
    }
  });

  it('is given the graph those files come from, which also answers dependents', () => {
    const bare = missing(/new Agent\(/g, 'dependencyGraph');
    expect(bare, `CLI agents with no import graph: ${bare.join(', ')}`).toEqual([]);
  });

  it('awaits the build on the one-shot path, where there is no second turn', () => {
    const src = stripComments(
      readFileSync(
        files.find((f) => f.endsWith('task.ts') && f.includes('sub-commands'))!,
        'utf8'
      )
    );
    // The same rule `warmChurn` follows: a graph that arrives after the only
    // turn has arrived for nobody, and the section reads as "this repository
    // has no centre" rather than "it was still being built".
    expect(src, 'vellum task builds its graph too late to use it').toMatch(
      /await\s+\w+\.build\(/
    );
  });

  it('opens no watcher for it — a command that ends must be able to', () => {
    const builders = files.filter((x) =>
      /new\s+\w*\.?DependencyGraphStore\(/.test(stripComments(readFileSync(x, 'utf8')))
    );
    expect(builders.length, 'no CLI path builds a graph store').toBeGreaterThan(0);
    for (const f of builders) {
      const src = stripComments(readFileSync(f, 'utf8'));
      // Matched on ANY identifier, not the one the deps literal happens to
      // use: the store is assigned twice here (`store`, then `graphStore`),
      // and a gate pinned to the second name missed a `store.watch()` on the
      // first. Mutation found that.
      expect(
        src,
        `${f.split(/[\\/]/).slice(-2).join('/')} starts a graph watcher it never disposes`
      ).not.toMatch(/\b\w+\??\.watch\(\s*\)/);
    }
  });

  it('gives the REPL the git connection, and the one-shot path none', () => {
    const bare = missing(/new Agent\(/g, 'gitConnection');
    expect(bare).toEqual(['sub-commands/task.ts']);
  });

  it('is given a spend manager, or a scripted run has no ceiling', () => {
    const bare = missing(/new Agent\(/g, 'spendManager');
    expect(bare, `CLI agents with no spend limit: ${bare.join(', ')}`).toEqual([]);
  });

  it('is given the audit log the spend manager reads, or the brake sees nothing', () => {
    const bare = missing(/new Agent\(/g, 'auditLog');
    expect(bare, `CLI agents that record no outbound request: ${bare.join(', ')}`).toEqual([]);
  });

  /**
   * The turn that starts a dev server is not the turn that screenshots it.
   *
   * `createShellRunner` already tracks the URLs — `getDevServers()`, the same
   * sniffer the desktop has — and the REPL passes it. `vellum task` built the
   * identical runner and kept the answer to itself, so a one-shot run read
   * its own URL once, in the `background: "start"` result, and had no way
   * back to it: no "Running dev servers" in the prompt, and nothing for
   * `take_screenshot`'s loopback refusal to name as the way out.
   */
  it('is given the dev-server registry its own terminal already keeps', () => {
    const bare = missing(/new Agent\(/g, 'devServers');
    expect(bare, `CLI agents blind to their own dev servers: ${bare.join(', ')}`).toEqual([]);
  });

  it('is given a compactor, or a long run fills the window and stops', () => {
    const bare = missing(/new Agent\(/g, 'compactor');
    expect(bare, `CLI agents that cannot compact: ${bare.join(', ')}`).toEqual([]);
  });

  it('is given the path-scoped rules loader, or `vellum init` writes into a void', () => {
    const bare = missing(/new Agent\(/g, 'rules');
    expect(bare, `CLI agents with no rules loader: ${bare.join(', ')}`).toEqual([]);
  });

  it('hands the same tracker to the Compactor, or pruned reads are never forgotten', () => {
    // `forgetPrunedReads` returns early without one, so compaction would clip
    // the file content the invariant stands on while the tracker went on
    // saying the file was read - the exact failure the desktop side fixed.
    const bare = missing(/new (?:Compactor|CompactorClass)\(/g);
    expect(bare, `CLI compactors with no file-state tracker: ${bare.join(', ')}`).toEqual([]);
  });
});

describe('what the CLI sends a provider', () => {
  /**
   * The gate above proves a PrivacyManager is wired. This proves what one is
   * for, against the real `Redactor` and the real default settings — because
   * "a dep is present" is not the property anyone cares about.
   */
  const captured: Array<{ system: string; messages: unknown }> = [];

  const capturingProvider = () =>
    ({
      id: 'anthropic',
      displayName: 'Stub',
      models: [],
      stream(req: { system: string; messages: unknown }) {
        captured.push({ system: req.system, messages: req.messages });
        return {
          async *[Symbol.asyncIterator]() {
            yield {
              type: 'message-stop',
              stopReason: 'end_turn',
              usage: { inputTokens: 0, outputTokens: 0 },
            };
          },
        };
      },
    }) as never;

  const SECRET = 'sk-ant-api03-AAAABBBBCCCCDDDDEEEEFFFFGGGGHHHHIIIIJJJJKKKKLLLL';

  const runWith = async (privacy?: unknown): Promise<string> => {
    captured.length = 0;
    const { Agent } = await import('../../main/agent/agent');
    const { MODES } = await import('../../main/agent/modes');
    const agent = new Agent({
      provider: capturingProvider(),
      apiKey: 'test',
      model: 'stub-model',
      mode: MODES.agent,
      tools: [],
      workspace: { getRoot: () => null, resolvePath: (p: string) => p } as never,
      mainWindow: null,
      diffQueue: { request: async () => ({ decision: 'apply', content: '' }) } as never,
      terminal: { run: async () => ({ id: 't', code: 0, output: '' }) } as never,
      ...(privacy ? { privacy } : {}),
    } as never);
    await agent.sendMessage(`here is the key: ${SECRET}`);
    return JSON.stringify(captured[0]?.messages ?? '');
  };

  it('sends a secret verbatim with no privacy manager — what both paths shipped', async () => {
    expect(await runWith(undefined)).toContain(SECRET);
  });

  it('strips it when one is wired, with nobody changing a setting', async () => {
    const { PrivacyManager } = await import('../../main/privacy/privacy-manager');
    const out = await runWith(new PrivacyManager());
    expect(out).not.toContain(SECRET);
    // Redacted, not dropped: the model still sees that something was there.
    expect(out).toMatch(/REDACTED|redacted/);
  });
});

/**
 * What a spend limit is worth, with and without.
 *
 * The gate above proves a manager is wired. This proves what one DOES, and it
 * is the first test of that guard anywhere: `agent.ts` reads
 * `if (this.deps.spendManager) { await assertNotBlocked(); }` and nothing in
 * the suite had ever exercised either branch. An absent manager is not "no
 * limit configured" — it is no limit enforced, and the turn goes to the
 * provider.
 */
/**
 * What a memory store is FOR, against the real prompt builder.
 *
 * The gate above proves one is wired; this proves what one does. The digest
 * rides in the CACHEABLE half, so the only honest place to read it is the
 * system prompt the provider was sent.
 */
describe('the memory digest reaching the model', () => {
  const systems: string[] = [];

  const capturingProvider = () =>
    ({
      id: 'anthropic',
      displayName: 'Stub',
      models: [],
      stream(req: { system: string }) {
        systems.push(req.system);
        return {
          async *[Symbol.asyncIterator]() {
            yield {
              type: 'message-stop',
              stopReason: 'end_turn',
              usage: { inputTokens: 0, outputTokens: 0 },
            };
          },
        };
      },
    }) as never;

  const NOTE = 'money is integers in minor units, never a float';

  const runWith = async (memory?: unknown): Promise<string> => {
    systems.length = 0;
    const { Agent } = await import('../../main/agent/agent');
    const { MODES } = await import('../../main/agent/modes');
    const agent = new Agent({
      provider: capturingProvider(),
      apiKey: 'test',
      model: 'stub-model',
      mode: MODES.agent,
      tools: [],
      workspace: { getRoot: () => null, resolvePath: (p: string) => p } as never,
      mainWindow: null,
      diffQueue: { request: async () => ({ decision: 'apply', content: '' }) } as never,
      terminal: { run: async () => ({ id: 't', code: 0, output: '' }) } as never,
      ...(memory ? { memory } : {}),
    } as never);
    await agent.sendMessage('hi');
    return systems[0] ?? '';
  };

  it('sends none with no store \u2014 what `vellum task` shipped', async () => {
    expect(await runWith(undefined)).not.toContain(NOTE);
  });

  it('carries the digest when one is wired', async () => {
    const store = { getAutoLoadedDigest: async () => `- ${NOTE}` };
    expect(await runWith(store)).toContain(NOTE);
  });
});

/**
 * What the store is FOR, end to end: the model can read back what was cut.
 *
 * The gate above proves one is wired. This proves the round trip against the
 * real store and the real path resolver, because "a dep is present" is not
 * the property anyone cares about — the preview names a path, and that path
 * has to open.
 */
describe('recovering an overflowing tool result', () => {
  it('parks the full text and hands back a path that resolves', async () => {
    const { ToolOutputStore, MOUNT } = await import('../../main/tools/output-store');
    const { WorkspaceService } = await import('../../main/workspace/service');
    const fsp = await import('node:fs/promises');
    const osm = await import('node:os');
    const pathm = await import('node:path');

    const dir = await fsp.mkdtemp(pathm.join(osm.tmpdir(), 'vlm-out-'));
    const store = new ToolOutputStore(pathm.join(dir, 'tool-output'));
    const workspace = new WorkspaceService();
    workspace.setRoot(dir);
    workspace.setManagedReadDir(MOUNT, store.directory);

    // Well past the 32 KB / 2000-line budget, with a needle in the middle
    // that head-and-tail trimming cannot keep.
    const needle = 'THE-LINE-THAT-MATTERS';
    const body = Array.from({ length: 4000 }, (_, i) =>
      i === 2000 ? needle : `line ${i} ${'x'.repeat(40)}`
    ).join('\n');

    const bound = await store.bound(body, 'tool_use_42');
    expect(bound.content).not.toContain(needle);
    expect(bound.outputPath, 'nothing was parked').toBeTruthy();
    expect(bound.content).toContain(bound.outputPath!);

    // The path the preview names is one the read side actually resolves.
    const resolved = workspace.resolveReadPath(bound.outputPath!);
    expect(await fsp.readFile(resolved, 'utf-8')).toContain(needle);

    await fsp.rm(dir, { recursive: true, force: true });
  });

  it('is a no-op on output that fits, so it costs nothing until it matters', async () => {
    const { ToolOutputStore } = await import('../../main/tools/output-store');
    const osm = await import('node:os');
    const pathm = await import('node:path');
    const fsp = await import('node:fs/promises');
    const dir = pathm.join(osm.tmpdir(), 'vlm-out-unused');
    const store = new ToolOutputStore(dir);
    const bound = await store.bound('short and tidy', 'tool_use_1');
    expect(bound.content).toBe('short and tidy');
    expect(bound.outputPath).toBeUndefined();
    // Nothing was even created.
    await expect(fsp.stat(dir)).rejects.toThrow();
  });
});

/**
 * What the hints are FOR, against the real prompt builder.
 *
 * The gate proves the dep is passed; this proves what one does. The hints
 * ride in the VOLATILE half — appended to the last message rather than kept
 * in the cacheable system prompt — so the messages are where to read them,
 * the same place the rules loader's test looks.
 */
describe('tool reliability reaching the model', () => {
  const sent: Array<{ system: string; messages: unknown }> = [];

  const capturingProvider = () =>
    ({
      id: 'anthropic',
      displayName: 'Stub',
      models: [],
      stream(req: { system: string; messages: unknown }) {
        sent.push({ system: req.system, messages: req.messages });
        return {
          async *[Symbol.asyncIterator]() {
            yield {
              type: 'message-stop',
              stopReason: 'end_turn',
              usage: { inputTokens: 0, outputTokens: 0 },
            };
          },
        };
      },
    }) as never;

  const HINT = 'execute_command fails often here: `&&` is not a chain in this shell';

  const runWith = async (toolHints?: unknown): Promise<string> => {
    sent.length = 0;
    const { Agent } = await import('../../main/agent/agent');
    const { MODES } = await import('../../main/agent/modes');
    const agent = new Agent({
      provider: capturingProvider(),
      apiKey: 'test',
      model: 'stub-model',
      mode: MODES.agent,
      tools: [],
      workspace: { getRoot: () => null, resolvePath: (p: string) => p } as never,
      mainWindow: null,
      diffQueue: { request: async () => ({ decision: 'apply', content: '' }) } as never,
      terminal: { run: async () => ({ id: 't', code: 0, output: '' }) } as never,
      ...(toolHints ? { toolHints } : {}),
    } as never);
    await agent.sendMessage('hi');
    return JSON.stringify(sent[0] ?? '');
  };

  it('says nothing about tool reliability with no hints \u2014 what the CLI shipped', async () => {
    expect(await runWith(undefined)).not.toContain('is not a chain in this shell');
  });

  it('carries the line when a recorder has something to say', async () => {
    expect(await runWith(() => [HINT])).toContain('is not a chain in this shell');
  });

  it('asks the hints for THIS model, since its own record outranks the pooled one', async () => {
    const asked: Array<string | undefined> = [];
    await runWith((model?: string) => {
      asked.push(model);
      return [];
    });
    expect(asked).toContain('stub-model');
  });
});

describe('a spend limit on the scripted path', () => {
  const calls: string[] = [];

  const countingProvider = () =>
    ({
      id: 'anthropic',
      displayName: 'Stub',
      models: [],
      stream() {
        calls.push('stream');
        return {
          async *[Symbol.asyncIterator]() {
            yield {
              type: 'message-stop',
              stopReason: 'end_turn',
              usage: { inputTokens: 0, outputTokens: 0 },
            };
          },
        };
      },
    }) as never;

  const runWith = async (spendManager?: unknown): Promise<{ reached: number; errors: string[] }> => {
    calls.length = 0;
    const { Agent } = await import('../../main/agent/agent');
    const { MODES } = await import('../../main/agent/modes');
    const errors: string[] = [];
    const agent = new Agent({
      provider: countingProvider(),
      apiKey: 'test',
      model: 'stub-model',
      mode: MODES.agent,
      tools: [],
      workspace: { getRoot: () => null, resolvePath: (p: string) => p } as never,
      mainWindow: null,
      diffQueue: { request: async () => ({ decision: 'apply', content: '' }) } as never,
      terminal: { run: async () => ({ id: 't', code: 0, output: '' }) } as never,
      ...(spendManager ? { spendManager } : {}),
    } as never);
    agent.on((e: { type: string; message?: string }) => {
      if (e.type === 'error') errors.push(e.message ?? '');
    });
    await agent.sendMessage('hi');
    return { reached: calls.length, errors };
  };

  it('spends with no manager — what `vellum task` shipped', async () => {
    const { reached, errors } = await runWith(undefined);
    // Requests went OUT. How many iterations an empty stub turn takes, and
    // that it ends with the empty-response error, is the harness — the
    // property is that nothing stopped the turn on SPEND.
    expect(reached).toBeGreaterThan(0);
    expect(errors.join(" ")).not.toMatch(/spend limit/i);
  });

  it('stops the turn before the provider when one says blocked', async () => {
    const { SpendLimitError } = await import('../../main/spend/spend-manager');
    const blocked = {
      assertNotBlocked: async () => {
        throw new SpendLimitError('daily');
      },
    };
    const { reached, errors } = await runWith(blocked);
    // Not one request went out, and the run said why rather than stopping
    // silently.
    expect(reached).toBe(0);
    expect(errors.join(' ')).toMatch(/daily/i);
  });

  it('lets an unblocked manager through, so the brake is not always on', async () => {
    const open = { assertNotBlocked: async () => {} };
    const { reached, errors } = await runWith(open);
    expect(reached).toBeGreaterThan(0);
    expect(errors.join(" ")).not.toMatch(/spend limit/i);
  });
});

/**
 * What a manager is FOR, against the real tool-list assembly.
 *
 * The gate above proves one is wired. This proves what one does: the tool
 * list the provider receives is built inside `singleTurn`, so the only way to
 * see whether a server's tools reached the model is to read the request.
 */
describe('MCP tools reaching the model', () => {
  const seen: string[][] = [];

  const capturingProvider = () =>
    ({
      id: 'anthropic',
      displayName: 'Stub',
      models: [],
      stream(req: { tools?: Array<{ name: string }> }) {
        seen.push((req.tools ?? []).map((t) => t.name));
        return {
          async *[Symbol.asyncIterator]() {
            yield {
              type: 'message-stop',
              stopReason: 'end_turn',
              usage: { inputTokens: 0, outputTokens: 0 },
            };
          },
        };
      },
    }) as never;

  const runWith = async (mcp?: unknown): Promise<string[]> => {
    seen.length = 0;
    const { Agent } = await import('../../main/agent/agent');
    const { MODES } = await import('../../main/agent/modes');
    const agent = new Agent({
      provider: capturingProvider(),
      apiKey: 'test',
      model: 'stub-model',
      mode: MODES.agent,
      tools: [],
      workspace: { getRoot: () => null, resolvePath: (p: string) => p } as never,
      mainWindow: null,
      diffQueue: { request: async () => ({ decision: 'apply', content: '' }) } as never,
      terminal: { run: async () => ({ id: 't', code: 0, output: '' }) } as never,
      ...(mcp ? { mcp } : {}),
    } as never);
    await agent.sendMessage('hi');
    return seen[0] ?? [];
  };

  const oneServer = {
    listTools: () => [
      {
        serverName: 'github',
        toolName: 'get_issue',
        description: 'Read an issue',
        inputSchema: { type: 'object', properties: {} },
        readOnlyHint: true,
      },
    ],
    callTool: async () => ({ content: '', isError: false }),
  };

  it('sends none with no manager — what `vellum task` shipped', async () => {
    expect(await runWith(undefined)).toEqual([]);
  });

  it('sends the server\'s tools when one is wired, named mcp__server__tool', async () => {
    expect(await runWith(oneServer)).toEqual(['mcp__github__get_issue']);
  });
});

describe('run_skill without a loader', () => {
  /** Why the wiring matters, in the tool's own words. */
  it('can only refuse, whatever skills are on disk', async () => {
    const { runSkillTool } = await import('../../main/tools/skill-tool');
    const r = await runSkillTool.execute({ skill: 'vellum-design' }, {} as never);
    expect(r.isError).toBe(true);
    // The intent, not the wording: the harness is declining a capability it
    // does not have here, which is a refusal and not the tool failing, and it
    // says what to do instead rather than stopping at "no".
    expect(r.errorKind).toBe('refusal');
    expect(r.content).toMatch(/normal tools/i);
  });

  it('resolves one when it is there', async () => {
    const { runSkillTool } = await import('../../main/tools/skill-tool');
    const entry = {
      id: 'vellum-design',
      path: '/skills/vellum-design/SKILL.md',
      frontmatter: { name: 'vellum-design', description: 'd' },
      body: 'THE PROTOCOL',
    };
    const ctx = {
      workspace: { getRoot: () => null },
      signal: new AbortController().signal,
      terminal: { run: async () => ({ id: 't', code: 0, output: '' }) },
      skillLoader: {
        get: () => entry,
        list: () => [entry],
        resolve: async () => 'THE PROTOCOL',
        stepsFor: () => [],
        checksFor: () => [],
      },
    } as never;
    const r = await runSkillTool.execute({ skill: 'vellum-design' }, ctx);
    expect(r.isError).toBeFalsy();
    expect(r.content).toContain('THE PROTOCOL');
  });
});

describe('what reaches the system prompt', () => {
  /**
   * The gate proves a loader is wired; this proves what one is for. The
   * project's instructions are the strongest steering signal the harness has,
   * and "a dep is present" is not the property anyone cares about.
   */
  const MARKER = 'NEVER USE TABS IN THIS REPOSITORY';

  const systemFor = async (claudemd?: unknown): Promise<string> => {
    const seen: string[] = [];
    const provider = {
      id: 'anthropic',
      displayName: 'Stub',
      models: [],
      stream(req: { system: string }) {
        seen.push(req.system);
        return {
          async *[Symbol.asyncIterator]() {
            yield {
              type: 'message-stop',
              stopReason: 'end_turn',
              usage: { inputTokens: 0, outputTokens: 0 },
            };
          },
        };
      },
    } as never;
    const { Agent } = await import('../../main/agent/agent');
    const { MODES } = await import('../../main/agent/modes');
    const agent = new Agent({
      provider,
      apiKey: 'test',
      model: 'stub-model',
      mode: MODES.agent,
      tools: [],
      workspace: { getRoot: () => null, resolvePath: (p: string) => p } as never,
      mainWindow: null,
      diffQueue: { request: async () => ({ decision: 'apply', content: '' }) } as never,
      terminal: { run: async () => ({ id: 't', code: 0, output: '' }) } as never,
      ...(claudemd ? { claudemd } : {}),
    } as never);
    await agent.sendMessage('hello');
    return seen[0] ?? '';
  };

  it('carries no project instructions with no loader — what both paths shipped', async () => {
    expect(await systemFor(undefined)).not.toContain(MARKER);
  });

  it('carries them when one is wired', async () => {
    const loaded = {
      getCached: () => ({
        fragments: [{ path: 'CLAUDE.md', source: 'project', body: MARKER, tokens: 8 }],
        totalTokens: 8,
      }),
    };
    expect(await systemFor(loaded)).toContain(MARKER);
  });
});

describe('a workspace rule reaching a turn', () => {
  /**
   * Rules ride in the VOLATILE half — appended to the last message rather
   * than stored in the system prompt, because the working set changes every
   * turn and `prefix-stability.test.ts` fails if a per-turn signal goes into
   * the cacheable prefix. So this looks at the messages, not the system.
   *
   * A rule with no `paths` is unconditionally active, which is what makes it
   * the honest minimum to assert: no touched file, no glob, still applied.
   */
  const RULE = 'ALL TIMESTAMPS IN THIS REPOSITORY ARE UTC';

  const messagesFor = async (rules?: unknown): Promise<string> => {
    const seen: unknown[] = [];
    const provider = {
      id: 'anthropic',
      displayName: 'Stub',
      models: [],
      stream(req: { messages: unknown }) {
        seen.push(req.messages);
        return {
          async *[Symbol.asyncIterator]() {
            yield {
              type: 'message-stop',
              stopReason: 'end_turn',
              usage: { inputTokens: 0, outputTokens: 0 },
            };
          },
        };
      },
    } as never;
    const { Agent } = await import('../../main/agent/agent');
    const { MODES } = await import('../../main/agent/modes');
    const agent = new Agent({
      provider,
      apiKey: 'test',
      model: 'stub-model',
      mode: MODES.agent,
      tools: [],
      workspace: { getRoot: () => null, resolvePath: (p: string) => p } as never,
      mainWindow: null,
      diffQueue: { request: async () => ({ decision: 'apply', content: '' }) } as never,
      terminal: { run: async () => ({ id: 't', code: 0, output: '' }) } as never,
      ...(rules ? { rules } : {}),
    } as never);
    await agent.sendMessage('hello');
    return JSON.stringify(seen[0] ?? '');
  };

  it('does not reach the turn with no loader — what both CLI paths shipped', async () => {
    expect(await messagesFor(undefined)).not.toContain(RULE);
  });

  it('reaches it when one is wired', async () => {
    const loader = {
      active: () => [
        { id: 'utc', name: 'utc', description: 'time', body: RULE, paths: [], active: true },
      ],
      markTouched: () => {},
    };
    expect(await messagesFor(loader)).toContain(RULE);
  });
});

/**
 * The safety net the REPL offered and never hung.
 *
 * `vellum chat` builds a real `SnapshotStore` — it opens the CLI database,
 * binds it to the workspace, re-binds it on `/workspace`, and hands it to
 * three slash commands: `/snapshot`, `/snapshots`, `/rewind`. What it never
 * did was give it to the AGENT, and `agent.ts` is the only thing that
 * captures on its own: `captureCheckpoint()` before a user message and a
 * per-turn capture after every assistant turn, both gated on
 * `deps.snapshotStore && deps.currentChatId`. The REPL passed the second and
 * not the first.
 *
 * So the per-turn net did not exist there. `/snapshots` listed nothing unless
 * the user had typed `/snapshot` by hand first, and `/rewind` could only
 * reach a capture they thought to take BEFORE the agent rewrote their files
 * — which is exactly the moment nobody thinks to take one. The desktop has
 * had both captures all along, and `/undo`, double-Esc and the turn card's
 * Undo are all built on them.
 *
 * Measured before wiring it, on this repository through the real store: 1,392
 * files, a cold capture of 810 ms writing 11.4 MB of content-addressed blobs,
 * and a WARM one of 215 ms writing ZERO new bytes, because an unchanged tree
 * hashes to blobs that are already on disk. Both captures are fire-and-forget,
 * so neither sits on the turn's critical path, and `enforceLimit(chatId, 50)`
 * with its blob GC is what bounds the disk.
 *
 * `vellum task` deliberately gets neither. It is one shot: it passes no
 * `currentChatId` (no transcript to index against) and there is no second
 * turn to rewind to, so a full tree hash per run would be paid by the eval
 * harness sixteen times for a net nobody can reach.
 */
describe('the REPL captures the state it offers to rewind to', () => {
  const stubProvider = () =>
    ({
      id: 'anthropic',
      displayName: 'Stub',
      models: [],
      stream() {
        return {
          async *[Symbol.asyncIterator]() {
            yield {
              type: 'message-stop',
              stopReason: 'end_turn',
              usage: { inputTokens: 0, outputTokens: 0 },
            };
          },
        };
      },
    }) as never;

  /** Every capture the agent asked for, in order. */
  const runWith = async (
    extra: Record<string, unknown>
  ): Promise<Array<{ chatId: string; turnIndex: number; kind: string }>> => {
    const calls: Array<{ chatId: string; turnIndex: number; kind: string }> = [];
    const { Agent } = await import('../../main/agent/agent');
    const { MODES } = await import('../../main/agent/modes');
    const agent = new Agent({
      provider: stubProvider(),
      apiKey: 'test',
      model: 'stub-model',
      mode: MODES.agent,
      tools: [],
      workspace: { getRoot: () => null, resolvePath: (p: string) => p } as never,
      mainWindow: null,
      diffQueue: { request: async () => ({ decision: 'apply', content: '' }) } as never,
      terminal: { run: async () => ({ id: 't', code: 0, output: '' }) } as never,
      snapshotStore: {
        capture: async (chatId: string, turnIndex: number, kind = 'turn') => {
          calls.push({ chatId, turnIndex, kind });
          return { id: 's' + String(calls.length) };
        },
        enforceLimit: () => {},
      },
      ...extra,
    } as never);
    await agent.sendMessage('go');
    return calls;
  };

  it('captures a checkpoint and a turn when it holds the chat id', async () => {
    const calls = await runWith({ currentChatId: 'c1' });
    await vi.waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(2));
    // Kinds, not a count: the stub answers with no content, so the turn
    // recovery ladder runs the iteration again and the per-turn capture
    // fires once per iteration. What this asserts is that BOTH captures
    // happen and both carry the chat id.
    expect([...new Set(calls.map((c) => c.kind))].sort()).toEqual(['checkpoint', 'turn']);
    expect(calls.every((c) => c.chatId === 'c1')).toBe(true);
  });

  it('captures nothing without one — what the REPL shipped', async () => {
    const calls = await runWith({});
    expect(calls).toEqual([]);
  });

  it('the REPL hands its store to the Agent', () => {
    const src = stripComments(
      readFileSync(join(process.cwd(), 'src', 'cli', 'bridge', 'agent-bridge.ts'), 'utf-8')
        .split(CRLF)
        .join(LF)
    );
    const literals = literalsIn(src, 'Agent');
    expect(literals.length, 'no Agent literal found to check').toBeGreaterThan(0);
    expect(
      literals.some((b) => /\bsnapshotStore\s*[,:}]/.test(b)),
      'vellum chat builds a SnapshotStore and never hands it to the Agent'
    ).toBe(true);
  });
});

/**
 * The seatbelt the CLI never had.
 *
 * `PermissionEngine.decideForTool` runs a danger gate BEFORE anything else,
 * and its own comment says why: catastrophe-class shell lines "require a
 * one-time confirmation even in bypass mode, and an Allow-rule must not
 * silence it: the user opted out of routine prompts, not out of a seatbelt".
 * The CLI passed no engine at all, so `agent.ts`’s
 * `if (this.deps.permissionEngine && tool)` was false and `execute_command`
 * ran whatever it was handed — `rm -rf /` included — while the desktop
 * stopped the same line.
 *
 * The engine is pure: no Electron import, and its DEFAULT mode is already
 * `bypass-permissions`, so one with no rules store attached changes nothing
 * except the seatbelt. That is what makes this wiring small enough to be
 * obviously right.
 *
 * It goes on the UNATTENDED paths only, and the asymmetry is the point.
 * `vellum task` and `vellum serve` have nobody to ask by definition, so the
 * `ask` the danger gate returns has exactly one honest answer there — the
 * refusal `agent.ts` now gives when no approval surface exists. `vellum chat`
 * is deliberately left bare: an interactive user cleaning a build directory
 * types `rm -rf build`, which this gate catches, and handing them a refusal
 * with no way to say yes would take away a capability they have today. That
 * one needs a stdin approval prompt first, the way `DiffPrompt` already asks
 * about a write.
 */
describe('a catastrophe-class command on a host with nobody to ask', () => {
  const shellTurn = [
    { type: 'message-start' },
    { type: 'tool-use-start', id: 'x1', name: 'execute_command' },
    { type: 'tool-use-stop', id: 'x1', finalInput: { command: 'rm -rf /' } },
    { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
  ];
  const safeTurn = [
    { type: 'message-start' },
    { type: 'tool-use-start', id: 'x2', name: 'execute_command' },
    { type: 'tool-use-stop', id: 'x2', finalInput: { command: 'npm test' } },
    { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
  ];
  const endTurn = [
    { type: 'message-start' },
    { type: 'text-delta', text: 'done' },
    { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
  ];

  const ranWith = async (
    turn: unknown[],
    withEngine: boolean
  ): Promise<{ ran: string[]; kinds: string[] }> => {
    const ran: string[] = [];
    const kinds: string[] = [];
    const scripts = [turn, endTurn, endTurn];
    let i = 0;
    const { Agent } = await import('../../main/agent/agent');
    const { MODES } = await import('../../main/agent/modes');
    const { PermissionEngine } = await import('../../main/permissions/permission-engine');
    const agent = new Agent({
      provider: {
        id: 'anthropic',
        displayName: 'Stub',
        models: [],
        stream: () => {
          const chunks = scripts[i++] ?? endTurn;
          return {
            async *[Symbol.asyncIterator]() {
              for (const c of chunks) yield c;
            },
          };
        },
      },
      apiKey: 'test',
      model: 'stub-model',
      mode: MODES.agent,
      tools: [
        {
          capability: 'execute',
          destructive: true,
          definition: {
            name: 'execute_command',
            description: 'run',
            input_schema: { type: 'object', properties: {} },
          },
          execute: async (input: { command: string }) => {
            ran.push(input.command);
            return { content: 'ran' };
          },
        },
      ],
      workspace: { getRoot: () => null, resolvePath: (p: string) => p, getAllFiles: async () => [] },
      mainWindow: null,
      diffQueue: { request: async () => ({ decision: 'apply', content: '' }) },
      terminal: { run: async () => ({ id: 't', code: 0, output: '' }) },
      ...(withEngine ? { permissionEngine: new PermissionEngine() } : {}),
    } as never);
    agent.on((e) => {
      if (e.type === 'tool-execute-end' && e.isError) kinds.push(e.errorKind ?? 'fault');
    });
    await agent.sendMessage('go');
    return { ran, kinds };
  };

  it('is refused, with the real engine and no approval surface', async () => {
    const { ran, kinds } = await ranWith(shellTurn, true);
    expect(ran, 'rm -rf / ran on a host with nobody to ask').toEqual([]);
    // Not a fault: the tool did not fail, the harness declined.
    expect(kinds).toEqual(['refusal']);
  });

  it('and an ordinary command is untouched', async () => {
    const { ran, kinds } = await ranWith(safeTurn, true);
    expect(ran).toEqual(['npm test']);
    expect(kinds).toEqual([]);
  });

  it('ran, before the engine was wired', async () => {
    const { ran } = await ranWith(shellTurn, false);
    expect(ran).toEqual(['rm -rf /']);
  });

  it('`vellum task` hands its Agent an engine', () => {
    const src = stripComments(
      readFileSync(join(process.cwd(), 'src', 'cli', 'sub-commands', 'task.ts'), 'utf-8')
        .split(CRLF)
        .join(LF)
    );
    expect(
      literalsIn(src, 'Agent').some((b) => /\bpermissionEngine\s*[,:}]/.test(b)),
      'vellum task runs unattended with no seatbelt'
    ).toBe(true);
  });

  it('`vellum serve` asks the bridge for one', () => {
    const src = stripComments(
      readFileSync(join(process.cwd(), 'src', 'cli', 'sub-commands', 'serve.ts'), 'utf-8')
        .split(CRLF)
        .join(LF)
    );
    expect(
      /\bunattended\s*:\s*true/.test(src),
      'vellum serve is network-reachable and runs with no seatbelt'
    ).toBe(true);
  });

  it('and the REPL still does not, on purpose', () => {
    // Stated as a property so it reads as a decision rather than an oversight:
    // the bridge attaches an engine only when its caller says the host is
    // unattended. An interactive session gets one when it gets a prompt.
    const src = stripComments(
      readFileSync(join(process.cwd(), 'src', 'cli', 'bridge', 'agent-bridge.ts'), 'utf-8')
        .split(CRLF)
        .join(LF)
    );
    const literal = literalsIn(src, 'Agent').find((b) => /\bpermissionEngine\b/.test(b));
    expect(literal, 'the bridge names no engine at all').toBeDefined();
    expect(
      /unattended/.test(literal ?? ''),
      'the bridge hands every session an engine, including the interactive one'
    ).toBe(true);
  });
});
