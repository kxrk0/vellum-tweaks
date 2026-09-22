// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { slashCommands, findSlashCommand } from './slash-commands';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';

/**
 * An alias you can see, search and be offered, and not type.
 *
 * `SlashCommand.aliases` says in its own doc that they "widen the surface so
 * muscle-memory names (e.g. `eslint`) still land" — which is a description of
 * typing one. `SlashHelpOverlay` prints them beside the id (`/lint / eslint`),
 * `ShortcutOverlay` searches them, and `fuzzyFilter` scores them so the
 * dropdown offers the command. But the composer resolved a typed command with
 * `slashCommands.find((c) => c.id === cmdName)`, so every one of the 104 alias
 * names across 67 commands answered `Unknown command: /<name>`. The dropdown
 * path worked, because picking a row inserts the id.
 *
 * Resolution is ids FIRST, then aliases, and that order is load-bearing rather
 * than tidy. Five names are claimed twice, and in each the id is the one that
 * must win:
 *
 *   /redo     the command that restores what /undo reverted, against an alias
 *             of /retry, which resends the last message
 *   /restore  a snapshot restore, against an alias of /git-restore, which
 *             discards a file's working-tree changes
 *   /init     the agent writing AGENTS.md, against an alias of /init-agents,
 *             which scaffolds one from DNA
 *   /branch   against an alias of /branches
 *   /serve    against an alias of /preview
 *
 * Resolving by array order would have given the first of each pair, silently.
 */

describe('findSlashCommand', () => {
  it('finds a command by its id', () => {
    expect(findSlashCommand('help')?.id).toBe('help');
  });

  it('finds a command by an alias, which is what aliases are for', () => {
    const again = findSlashCommand('again');
    expect(again, '/again is advertised in the help overlay').toBeDefined();
    expect(again?.id).toBe('retry');
  });

  it('answers nothing for a name nobody claims', () => {
    expect(findSlashCommand('definitely-not-a-command')).toBeUndefined();
  });

  it('prefers an id over another command own alias', () => {
    // The dangerous pair: /redo restores what /undo reverted; as an alias of
    // /retry it would resend the last user message instead.
    expect(findSlashCommand('redo')?.id).toBe('redo');
    expect(findSlashCommand('restore')?.id).toBe('restore');
    expect(findSlashCommand('init')?.id).toBe('init');
    expect(findSlashCommand('branch')?.id).toBe('branch');
    expect(findSlashCommand('serve')?.id).toBe('serve');
  });

  it('every id a command advertises resolves back to that command', () => {
    const wrong = slashCommands
      .map((c) => [c.id, findSlashCommand(c.id)?.id] as const)
      .filter(([id, got]) => got !== id);
    expect(wrong, JSON.stringify(wrong)).toEqual([]);
  });

  it('every alias resolves to something, and to its own command unless an id claims the name', () => {
    const ids = new Set(slashCommands.map((c) => c.id));
    const broken: string[] = [];
    for (const cmd of slashCommands) {
      for (const alias of cmd.aliases ?? []) {
        const got = findSlashCommand(alias);
        if (!got) {
          broken.push(`/${alias} (of ${cmd.id}) resolves to nothing`);
        } else if (got.id !== cmd.id && !ids.has(alias)) {
          broken.push(`/${alias} (of ${cmd.id}) resolved to ${got.id}`);
        }
      }
    }
    expect(broken, broken.join('\n')).toEqual([]);
  });
});

/**
 * And the composer has to USE it.
 *
 * `findSlashCommand` is pure and its tests say nothing about the one place a
 * typed command is resolved. Comments are stripped first, for the reason the
 * other source gates do it: the paragraph above the call names the symbol.
 */
describe('the composer resolves through it', () => {
  const src = stripComments(
    fs.readFileSync(
      path.join(__dirname, '..', 'components', 'ChatInput.tsx'),
      'utf-8'
    )
  );

  it('calls findSlashCommand for a typed name', () => {
    expect(src).toMatch(/findSlashCommand\(cmdName\)/);
  });

  it('does not resolve a typed name by id alone', () => {
    expect(src, 'the id-only lookup is back').not.toMatch(
      /slashCommands\.find\(\(c\) => c\.id === cmdName\)/
    );
  });
});
