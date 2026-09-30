import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '../../shared/strip-comments';

/**
 * The desktop hands the language server the folder it just opened.
 *
 * `workspace.setRoot` is overridden in `main/index.ts` and rebinds ten
 * subsystems, each taking the new `absolutePath`. The language server was the
 * one exception: it got `lsp.restart()`, which comes back on the root it was
 * ALREADY on — captured before `stop()` clears it.
 *
 * `initialRoot` is `workspace.getRoot()` at boot, and boot restores a root
 * only when `lastWorkspace` both exists AND is a registered project. A first
 * run, a session sandbox, an unregistered folder or a deleted directory all
 * leave it null, so `lsp.start` never ran — and the `restart()` on the
 * folder the user then picked restarted onto NOTHING. No tsserver for the
 * whole session, which is `read_file` offering no outline on any cut file and
 * `replace_in_file` running no pre-flight, both silently, because each
 * answers null when no server can be reached.
 *
 * A source gate, because the alternative is booting Electron: the question is
 * which argument the call site passes, and that is what the file says.
 */

const INDEX = stripComments(
  readFileSync(path.join(process.cwd(), 'src', 'main', 'index.ts'), 'utf-8').replace(/\r\n/g, '\n')
);

/** The body of the `workspace.setRoot` override. */
function setRootOverride(): string {
  const at = INDEX.indexOf('workspace.setRoot = (requested: string): boolean => {');
  expect(at, 'the setRoot override moved').toBeGreaterThan(-1);
  const open = INDEX.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < INDEX.length; i++) {
    if (INDEX[i] === '{') depth++;
    else if (INDEX[i] === '}' && --depth === 0) return INDEX.slice(open, i + 1);
  }
  return '';
}

describe('opening a folder on the desktop', () => {
  it('rebinds the language server to the folder that was opened', () => {
    const body = setRootOverride();
    expect(
      /lsp\.rebind\(\s*absolutePath\s*\)/.test(body),
      'the switch leaves the server where it was — or, from the welcome screen, unstarted'
    ).toBe(true);
    expect(
      /lsp\.restart\(/.test(body),
      'restart() comes back on the OLD root; it cannot carry the new one'
    ).toBe(false);
  });

  it('starts on the boot root through the same call', () => {
    // One channel for every bind, so a boot and a switch cannot race each
    // other into two servers.
    expect(
      /lsp\.rebind\(\s*initialRoot\s*\)/.test(INDEX),
      'the initial start bypasses the rebind channel'
    ).toBe(true);
  });

  it('a failed bind is still logged, now that it cannot reject', () => {
    // Every one of these call sites used to end in `.catch((err) =>
    // warnLspOnce(...))`. `rebind` never rejects, so without a subscriber the
    // only record that a language server failed to come up is gone - and
    // both readers answer null either way, which reads as "nobody looked".
    expect(
      /lsp\.onRebindError\(/.test(INDEX),
      'nothing hears about a server that could not start'
    ).toBe(true);
  });

  it('a dependency install still comes back on the SAME root', () => {
    // `restart()` is right for exactly this one caller, and keeping it is
    // what makes the distinction legible.
    const at = INDEX.indexOf("pkgWatcher.on('change'");
    expect(at, 'the package.json watcher moved').toBeGreaterThan(-1);
    expect(INDEX.slice(at, at + 260)).toMatch(/lsp\.restart\(/);
  });
});
