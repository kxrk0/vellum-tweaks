import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { unknownCommandNotice, parseErrorNotice, KNOWN_COMMANDS } from './cli-errors';

/**
 * The front door answered a typo two different wrong ways.
 *
 * Driven live (2026-09-22):
 *
 *   vellum frobnicate          -> 0 bytes of output, exit 0
 *   vellum task-typo "hello"   -> 0 bytes of output, exit 0
 *   vellum serve --provder x   -> [vellum-cli] fatal: CACError: Unknown
 *                                 option `--provder`
 *                                   at Command.checkUnknownOptions
 *                                     (…/node_modules/cac/dist/index.mjs:400)
 *                                   at CAC.runMatchedCommand …
 *                                 exit 1
 *
 * An unknown command is the worse of the two: a script that shells out to
 * `vellum <typo>` reads exit 0 and believes the work happened. cac's
 * `cli.parse()` matches nothing, falls through and returns, and `main()` ends.
 *
 * The other is a USER error rendered as a crash. `bin/vellum-cli.mjs`'s catch
 * writes `err.stack` verbatim, which is right for an unexpected throw and
 * wrong for the one thing cac raises on purpose — it prints five frames of
 * `node_modules` and the absolute install path at somebody who mistyped a
 * flag. cac also camelCases the name in its message, so `--nonsense-flag` is
 * reported as `--nonsenseFlag` and the typo is harder to see than before it
 * was reported.
 */

describe('unknownCommandNotice', () => {
  it('says nothing for no arguments, which main answers with the help', () => {
    expect(unknownCommandNotice([], KNOWN_COMMANDS)).toBeNull();
  });

  it('says nothing for a command that exists', () => {
    for (const cmd of KNOWN_COMMANDS) {
      expect(unknownCommandNotice([cmd, 'x'], KNOWN_COMMANDS), cmd).toBeNull();
    }
  });

  it('says nothing when the first token is a flag, which cac owns', () => {
    expect(unknownCommandNotice(['--version'], KNOWN_COMMANDS)).toBeNull();
    expect(unknownCommandNotice(['-h'], KNOWN_COMMANDS)).toBeNull();
  });

  it('names the token the user actually typed', () => {
    const msg = unknownCommandNotice(['frobnicate'], KNOWN_COMMANDS);
    expect(msg).toContain('frobnicate');
    expect(msg).toContain('vellum --help');
  });

  it('suggests the near miss, which is what a typo needs', () => {
    // The SUGGESTION, not just the name: the message also lists every
    // command, so `toContain('task')` passes with no suggestion at all — a
    // mutation sweep proved exactly that by deleting the line.
    expect(unknownCommandNotice(['task-typo'], KNOWN_COMMANDS)).toContain(
      'Did you mean `vellum task`?'
    );
    expect(unknownCommandNotice(['marginala'], KNOWN_COMMANDS)).toContain(
      'Did you mean `vellum marginalia`?'
    );
    expect(unknownCommandNotice(['serv'], KNOWN_COMMANDS)).toContain(
      'Did you mean `vellum serve`?'
    );
  });

  it('completes a prefix to the command closest in length', () => {
    // One rule for both directions. A sweep found the sort untested and
    // reversing it survived.
    expect(unknownCommandNotice(['b'], KNOWN_COMMANDS)).toContain(
      'Did you mean `vellum brain`?'
    );
    expect(unknownCommandNotice(['marg'], KNOWN_COMMANDS)).toContain(
      'Did you mean `vellum marginalia`?'
    );
    // Shorter than the token: `serves` completes back to `serve`.
    expect(unknownCommandNotice(['serves'], KNOWN_COMMANDS)).toContain(
      'Did you mean `vellum serve`?'
    );
  });

  it('breaks a tie by name, so the answer never depends on registry order', () => {
    // No two of the real commands tie, so this is asked with a list of its
    // own — `known` is a parameter for exactly this reason. A sweep found
    // the tie-break unexercised and deleting it survived.
    expect(unknownCommandNotice(['ab'], ['abd', 'abc'])).toContain(
      'Did you mean `vellum abc`?'
    );
  });

  it('suggests nothing rather than anything, when nothing is close', () => {
    const msg = unknownCommandNotice(['zzzzzzzz'], KNOWN_COMMANDS)!;
    expect(msg).toContain('zzzzzzzz');
    expect(msg).not.toMatch(/did you mean/i);
  });

  it('lists every command it knows, so the answer is in the message', () => {
    const msg = unknownCommandNotice(['zzzzzzzz'], KNOWN_COMMANDS)!;
    for (const cmd of KNOWN_COMMANDS) expect(msg, cmd).toContain(cmd);
  });
});

describe('parseErrorNotice', () => {
  const cacError = (message: string): Error => {
    const err = new Error(message);
    err.name = 'CACError';
    return err;
  };

  it('says nothing about an error cac did not raise', () => {
    expect(parseErrorNotice(new Error('boom'), ['serve'])).toBeNull();
    expect(parseErrorNotice('not an error', ['serve'])).toBeNull();
  });

  it('reports an unknown option without a single stack frame', () => {
    const msg = parseErrorNotice(
      cacError('Unknown option `--nonsenseFlag`'),
      ['serve', '--nonsense-flag']
    )!;
    expect(msg).not.toContain('node_modules');
    expect(msg).not.toContain('    at ');
  });

  it('names the spelling the user typed, not the camelCased one', () => {
    const msg = parseErrorNotice(
      cacError('Unknown option `--nonsenseFlag`'),
      ['serve', '--nonsense-flag']
    )!;
    expect(msg).toContain('--nonsense-flag');
    expect(msg).not.toContain('--nonsenseFlag');
  });

  it('keeps cac’s own spelling when no argument matches it', () => {
    // `--provder` has no dashes to fold, so cac reports it verbatim and there
    // is nothing to map back.
    const msg = parseErrorNotice(cacError('Unknown option `--provder`'), ['serve'])!;
    expect(msg).toContain('--provder');
  });

  it('points at the help for the command that was being run', () => {
    const msg = parseErrorNotice(cacError('Unknown option `--x`'), ['serve', '--x'])!;
    expect(msg).toContain('vellum serve --help');
  });

  it('points at the general help when no command was named', () => {
    const msg = parseErrorNotice(cacError('Unknown option `--x`'), ['--x'])!;
    expect(msg).toContain('vellum --help');
  });

  it('passes a cac error that is not about an option straight through', () => {
    const msg = parseErrorNotice(cacError('missing required args for command `task`'), ['task'])!;
    expect(msg).toContain('missing required args');
    expect(msg).not.toContain('    at ');
  });
});

describe('KNOWN_COMMANDS is the list index.ts actually registers', () => {
  /**
   * A name added to cac and not here would be reported as UNKNOWN by the very
   * notice meant to help — and worse, the check runs before parse, so the real
   * command would never run at all.
   */
  it('names every command cac is given, and no others', () => {
    const src = stripComments(
      fs.readFileSync(path.join(__dirname, 'index.ts'), 'utf8')
    );
    // `.alias(...)` counts: cac routes it and the notice runs BEFORE cac,
    // so an alias missing from the list is refused before the router that
    // knows it. `vellum brain` — the alias of `marginalia` — is how this
    // was found, by running it rather than by reading.
    const registered = [
      ...[...src.matchAll(/\.command\(\s*'([a-z-]+)/g)].map((m) => m[1]!),
      ...[...src.matchAll(/\.alias\(\s*'([a-z-]+)'/g)].map((m) => m[1]!),
    ];
    expect(registered.length, 'no .command(...) calls found — did the router move?')
      .toBeGreaterThan(2);
    expect([...registered].sort()).toEqual([...KNOWN_COMMANDS].sort());
  });
});

describe('main wires both of them', () => {
  /**
   * Both `index.ts` mutants survived the first sweep — reverting the command
   * check, and rethrowing a parse error into the shim's stack printer —
   * because nothing here looked at the router at all. These functions are
   * pure and provable; being CALLED is the other half.
   *
   * Anchored on the guards rather than on any sentence, so a comment naming
   * them cannot satisfy it.
   */
  const src = stripComments(fs.readFileSync(path.join(__dirname, 'index.ts'), 'utf8'));

  it('refuses an unknown command before cac ever parses', () => {
    const notice = src.indexOf('unknownCommandNotice(rawArgs, KNOWN_COMMANDS)');
    const parse = src.indexOf('cli.parse()');
    expect(notice, 'main no longer asks about the command').toBeGreaterThan(0);
    expect(parse).toBeGreaterThan(0);
    // BEFORE parse: afterwards there is nothing left to tell "ran nothing"
    // from "ran and said nothing".
    expect(notice).toBeLessThan(parse);
    expect(src.slice(notice, notice + 200)).toMatch(/process\.exit\(1\)/);
  });

  it('turns a cac parse error into the notice instead of a stack', () => {
    expect(src).toMatch(/catch[\s\S]{0,400}parseErrorNotice\(err, rawArgs\)/);
    // A real crash must still reach the shim, or this would swallow one.
    expect(src).toMatch(/if \(!notice\) throw err;/);
  });
});
