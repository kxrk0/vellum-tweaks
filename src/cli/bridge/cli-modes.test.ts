import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { getMode, isModeId, MODES } from '../../main/agent/modes';
import { toolsForMode } from '../../main/tools/registry';
import { NON_CLI_TOOL_NAMES } from './cli-tools';

/**
 * The CLI offered five modes and three of them did not exist.
 *
 * `src/cli/types.ts` carried a FOURTH copy of `ModeId` —
 * `'ask' | 'plan' | 'agent' | 'agent-yolo' | 'multitask'` — against the
 * three the product actually has (`ask`, `agent`, `design`). `getMode`
 * falls back to `DEFAULT_MODE` for an id it does not know, which is right
 * for a chat row persisted by an older version and wrong as the answer to a
 * user typing a command: `setMode('plan')` set the label to `plan`,
 * persisted `plan`, and ran the agent in AGENT mode.
 *
 * `/plan`'s own description was "Switch to plan mode (no writes, design
 * discussion)". A user asking for the mode that cannot write got the one
 * that can, with the status line agreeing with them. `/yolo` inverted the
 * same way: it warned that every write would auto-apply, then handed over a
 * mode that prompts for each one, and `Hint.ts` showed the yolo hint over
 * it. `design` — the seeing-agent loop, a mode that does exist — was not
 * offered at all.
 *
 * The two axes had been collapsed into one knob, too. The desktop's `/plan`
 * is a PERMISSION-mode action (`enterPlanMode()`); `/agent` and `/design`
 * are `changeMode`. The CLI has no PermissionEngine at all, so it has
 * exactly one axis — and two values on it that this host can run.
 */

const cliSrc = (rel: string): string =>
  readFileSync(path.join(__dirname, '..', rel), 'utf-8').replace(/\r\n/g, '\n');

/**
 * Comments out before any quote-pairing. "The rail's Browser tab" in a
 * `//` line opens a string as far as a regex is concerned, and the list it
 * was reading came back with half a paragraph as one of its entries.
 */
import { stripComments } from '../../shared/strip-comments';

/** The mode ids `src/cli/types.ts` declares. */
const declaredModeIds = (): string[] => {
  const src = cliSrc('types.ts');
  const m = /export type ModeId\s*=\s*([^;]+);/.exec(src);
  if (!m) throw new Error('no ModeId in src/cli/types.ts');
  return [...m[1]!.matchAll(/'([^']+)'/g)].map((x) => x[1]!);
};

describe('every mode the CLI offers is a mode', () => {
  it('declares only ids the main process knows', () => {
    const unknown = declaredModeIds().filter((id) => !isModeId(id));
    expect(unknown, `CLI ModeId declares modes that do not exist: ${unknown.join(', ')}`).toEqual(
      []
    );
  });

  /**
   * `design` is the one real mode the CLI deliberately does not offer, and
   * the reason is the same one that removed `search_code`: a tool that
   * cannot work is not offered, and neither is a mode whose protocol is
   * made of them. Design mode says to screenshot after every UI change and
   * judge the result — `take_screenshot` and `browser` are both in
   * `NON_CLI_TOOL_NAMES`, because the rail's Browser tab is a renderer
   * webview and there is none in a terminal.
   *
   * The exclusion is asserted against its CAUSE so that wiring a browser
   * into the CLI one day fails here rather than leaving the mode quietly
   * unavailable.
   */
  it('leaves out only the mode whose tools this host strips', () => {
    const declared = declaredModeIds();
    const missing = Object.keys(MODES).filter((id) => !declared.includes(id));
    expect(missing).toEqual(['design']);

    // Asked of the VALUE rather than of a regex over whichever file happens
    // to hold it — the set moved to `cli-tools.ts` when `vellum task` turned
    // out to be filtering one name of eleven, and a gate that parses a source
    // location goes red on the move rather than on the property.
    expect(NON_CLI_TOOL_NAMES.has('take_screenshot')).toBe(true);
    expect(NON_CLI_TOOL_NAMES.has('browser')).toBe(true);
  });

  /**
   * The one that inverts a safety promise. Whatever the CLI's read-only
   * mode is called, it must not carry a write tool.
   */
  it('has a read-only mode, and it cannot write', () => {
    const names = toolsForMode(getMode('ask')).map((t) => t.definition.name);
    expect(names).not.toContain('write_to_file');
    expect(names).not.toContain('replace_in_file');
  });

  it('resolves each declared id to the mode of that name, not to a fallback', () => {
    for (const id of declaredModeIds()) {
      expect(getMode(id).id, `getMode('${id}') is not '${id}'`).toBe(id);
    }
  });

  /**
   * What a user can actually trigger: every `setMode('…')` a slash command
   * makes must name a mode that exists. `/plan` and `/yolo` were the two
   * that did not, and both described behaviour opposite to what they gave.
   */
  it('offers no slash command that switches to a mode which does not exist', () => {
    const src = stripComments(cliSrc('bridge/cli-slash-commands.ts'));
    const asked = [...src.matchAll(/setMode\(\s*'([^']+)'\s*\)/g)].map((m) => m[1]!);
    expect(asked.length, 'no setMode call sites found — did the surface move?').toBeGreaterThan(0);
    const unknown = asked.filter((id) => !isModeId(id));
    expect(unknown, `slash commands switch to: ${unknown.join(', ')}`).toEqual([]);
  });

  it('does not advertise a mode in --mode help that it cannot switch to', () => {
    const src = cliSrc('index.ts');
    const help = /'--mode <name>'\s*,\s*'[^']*\(([^)]*)\)'/.exec(src);
    expect(help, 'no --mode help text in index.ts').toBeTruthy();
    const advertised = (help![1] ?? '')
      .split('|')
      .map((part) => part.trim())
      .filter((part) => part.length > 0 && !part.includes(' '));
    expect(advertised.length, 'parsed no mode names out of the help text').toBeGreaterThan(0);
    const unknown = advertised.filter((id) => !isModeId(id));
    expect(unknown, `--mode help advertises: ${unknown.join(', ')}`).toEqual([]);
  });
});
