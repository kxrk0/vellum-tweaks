import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { createApprovalHandler } from './approval-handler';

/**
 * The seatbelt `vellum chat` did not have.
 *
 * `agent.ts` runs its permission check inside
 * `if (this.deps.permissionEngine && tool)`, so a host with no engine is not
 * "permissions off" — it is the check absent. `vellum task` and
 * `vellum serve` were given one on 2026-09-20 and REFUSE what it flags,
 * because an unattended run has nobody to ask. The REPL was deliberately
 * left bare in the same change, for a real reason: an interactive user
 * cleaning a build directory types `rm -rf build`, `classifyDanger` catches
 * exactly that, and handing them a refusal with no way to say yes takes away
 * something they can do today.
 *
 * So the REPL gets the engine together with a way to answer it. This is the
 * queue half — the same shape as `diff-handler`, which holds a write pending
 * until the ink overlay answers.
 *
 * Two things it deliberately does NOT copy from that handler:
 *
 *  - **No bulk mode.** `apply-all` on diffs is eyeballing one file and
 *    trusting the rest. The permission gate only fires for catastrophe class
 *    — `classifyDanger` is narrow on purpose, "because a chatty gate teaches
 *    the user to click through it" — so an "allow all" would disarm exactly
 *    the thing that just fired.
 *  - **No remember.** The desktop's "allow & remember" writes an exact-match
 *    rule through `PermissionEngine.getRulesStore()`. The REPL's engine is
 *    built bare, with no store behind it, so a remembered answer would have
 *    nowhere to go and would read as a promise the next session breaks.
 */
describe('createApprovalHandler', () => {
  const ASK = {
    toolName: 'execute_command',
    summary: 'rm -rf build',
    destructive: true,
    capability: 'shell' as const,
  };

  it('holds the call until somebody answers', async () => {
    const h = createApprovalHandler();
    let settled = false;
    const p = h.request(ASK).then((d) => {
      settled = true;
      return d;
    });
    await Promise.resolve();
    expect(settled, 'the agent was let through without an answer').toBe(false);
    h.decideActive('allow');
    expect((await p).decision).toBe('allow');
  });

  it('carries the denial back as a denial', async () => {
    const h = createApprovalHandler();
    const p = h.request(ASK);
    h.decideActive('deny');
    expect((await p).decision).toBe('deny');
  });

  it('shows one question at a time, in the order they arrived', async () => {
    const h = createApprovalHandler();
    const first = h.request({ ...ASK, summary: 'rm -rf build' });
    const second = h.request({ ...ASK, summary: 'rm -rf dist' });
    expect(h.active()?.summary).toBe('rm -rf build');
    expect(h.pendingCount()).toBe(2);
    h.decideActive('deny');
    expect((await first).decision).toBe('deny');
    expect(h.active()?.summary).toBe('rm -rf dist');
    h.decideActive('allow');
    expect((await second).decision).toBe('allow');
    expect(h.active()).toBeNull();
  });

  it('tells the UI when a question arrives and when it leaves', () => {
    const h = createApprovalHandler();
    const seen = vi.fn();
    h.on(seen);
    void h.request(ASK);
    expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ summary: 'rm -rf build' }), 1);
    h.decideActive('allow');
    expect(seen).toHaveBeenLastCalledWith(null, 0);
  });

  it('gives every question its own id, and answers the one it was asked', async () => {
    const h = createApprovalHandler();
    const p = h.request(ASK);
    const id = h.active()!.id;
    h.decideActive('allow');
    expect((await p).id).toBe(id);
  });

  it('answering nothing is not an error', () => {
    const h = createApprovalHandler();
    expect(() => h.decideActive('allow')).not.toThrow();
  });

  it('denies everything still waiting when the session ends', async () => {
    // A REPL that exits with a question on screen must not leave the agent
    // waiting on a promise nobody will ever settle. Deny is the only safe
    // answer to give on the way out.
    const h = createApprovalHandler();
    const a = h.request(ASK);
    const b = h.request({ ...ASK, summary: 'rm -rf dist' });
    h.denyAll();
    expect((await a).decision).toBe('deny');
    expect((await b).decision).toBe('deny');
    expect(h.pendingCount()).toBe(0);
  });

  it('keeps denying once the session has ended', async () => {
    // Anything the agent asks after teardown is answered rather than parked.
    const h = createApprovalHandler();
    h.denyAll();
    expect((await h.request(ASK)).decision).toBe('deny');
  });

  it('never offers to remember an answer', async () => {
    // `remember` would write through a rules store this host has not got,
    // so an allow is for this call and says nothing about the next one.
    const h = createApprovalHandler();
    const p = h.request(ASK);
    h.decideActive('allow');
    expect((await p).remember).toBeUndefined();
  });
});

/**
 * The wiring, which is where this feature lives or dies.
 *
 * The queue above is pure, so every case in it passes on a bridge that never
 * builds an engine — which is exactly the state `vellum chat` shipped in.
 * `agent.ts` reads `if (this.deps.permissionEngine && tool)`, so the absence
 * is not "permissions off", it is the danger gate never running.
 */
describe('the REPL is wired to ask', () => {
  const bridge = stripComments(
    readFileSync(join(process.cwd(), 'src', 'cli', 'bridge', 'agent-bridge.ts'), 'utf-8')
  );
  const app = stripComments(
    readFileSync(join(process.cwd(), 'src', 'cli', 'repl', 'App.ts'), 'utf-8')
  );

  it('the bridge builds a permission engine for every host', () => {
    // It used to build one only for `opts.unattended`, so the interactive
    // session — the one with a person who can answer — had no gate at all.
    expect(bridge).toContain('new permMod.PermissionEngine()');
    // Nothing between the declaration and the construction may mention the
    // unattended flag: any shape that guards the build on it — an `if`, a
    // ternary, an early return — puts the interactive session back where it
    // started, with no gate at all.
    const decl = bridge.indexOf('let permissionEngine');
    const build = bridge.indexOf('new permMod.PermissionEngine()');
    expect(decl).toBeGreaterThan(-1);
    expect(build).toBeGreaterThan(decl);
    expect(
      bridge.slice(decl, build),
      'the engine is built only for unattended hosts again'
    ).not.toContain('opts.unattended');
  });

  it('hands the engine to the agent', () => {
    expect(bridge).toMatch(/\.\.\.\(permissionEngine \? \{ permissionEngine \} : \{\}\)/);
  });

  it('hands the queue to the agent, and only where somebody can answer', () => {
    // An engine with no queue REFUSES what it flags. Right for
    // `vellum serve`; on an interactive session it would take away
    // `rm -rf build` rather than guard it.
    expect(bridge).toMatch(
      /\.\.\.\(opts\.unattended \? \{\} : \{ toolApprovalQueue: approvals \}\)/
    );
  });

  it('denies what is still waiting when the session ends', () => {
    const shutdown = bridge.indexOf('shutdown: async () => {');
    expect(shutdown).toBeGreaterThan(-1);
    const body = bridge.slice(shutdown, shutdown + 2000);
    expect(body, 'shutdown leaves the agent on a promise nobody settles').toContain(
      'approvals.denyAll()'
    );
  });

  it('the REPL subscribes and renders the prompt', () => {
    expect(app).toContain('bridge.approvals.on(');
    expect(app).toContain('h(ApprovalPrompt, {');
  });

  it('the question outranks the diff prompt', () => {
    // Both capture the keyboard. A diff waiting behind a `rm -rf` question
    // would eat the keystroke meant for the one that matters.
    expect(app).toMatch(/noDialog && showAskPrompt &&/);
    expect(app).toMatch(/noDialog && !showAskPrompt && showDiffPrompt &&/);
  });
});

/**
 * The panel's keys.
 *
 * `DiffPrompt` takes Enter as apply, which is right for an edit the user has
 * just read. Here the same reflex would approve a delete, so Enter is not a
 * yes and an unrecognised key does nothing at all — the safe default and
 * the convenient one are opposites in this panel.
 */
describe('ApprovalPrompt keys', () => {
  const prompt = stripComments(
    readFileSync(join(process.cwd(), 'src', 'cli', 'repl', 'ApprovalPrompt.ts'), 'utf-8')
  );

  it('does not take Enter as approval', () => {
    expect(prompt, 'Enter approves a catastrophe-class command').not.toMatch(
      /key\.return[^;]*decideActive\('allow'\)/s
    );
    expect(prompt).not.toContain('key.return');
  });

  it('answers only y and n, with Esc as a refusal', () => {
    expect(prompt).toMatch(/input === 'y'/);
    expect(prompt).toMatch(/input === 'n'/);
    expect(prompt).toMatch(/key\.escape/);
  });

  it('offers no way to allow the rest', () => {
    // The gate is narrow by design, so draining the queue would disarm
    // exactly what fired.
    expect(prompt).not.toContain('allow-all');
    expect(prompt).not.toMatch(/bulk/i);
  });
});
