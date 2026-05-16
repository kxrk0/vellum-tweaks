/**
 * slash-dispatcher — parses a `/foo bar baz` line and routes it to
 * the matching `CliSlash`. Anything not starting with a `/` is left
 * for the agent (returns `false`).
 *
 * Two short alias resolutions happen here so we don't bake them into
 * every handler:
 *   - case-insensitive id match
 *   - `?` after the id treats the rest as a help query (no-op for now)
 */

import { cliSlashCommands, findSlash, type SlashContext } from './cli-slash-commands';

export interface SlashDispatcher {
  /** Returns true if the input was handled as a slash command. */
  dispatch(input: string, ctx: SlashContext): Promise<boolean>;
  /** Autocomplete: returns command ids matching the partial. */
  complete(partial: string): string[];
}

export function createSlashDispatcher(): SlashDispatcher {
  return {
    async dispatch(input, ctx): Promise<boolean> {
      const trimmed = input.trim();
      if (!trimmed.startsWith('/')) return false;
      const space = trimmed.indexOf(' ');
      const id = (space === -1 ? trimmed.slice(1) : trimmed.slice(1, space)).toLowerCase();
      const args = space === -1 ? '' : trimmed.slice(space + 1);
      const cmd = findSlash(id);
      if (!cmd) {
        ctx.notice(
          `Unknown slash: /${id}. Type /help to list commands.`,
          'yellow'
        );
        return true;
      }
      try {
        await cmd.run(args, ctx);
      } catch (err) {
        ctx.notice(
          `/${id} failed: ${(err as Error).message}`,
          'red'
        );
      }
      return true;
    },

    complete(partial): string[] {
      const stripped = partial.startsWith('/') ? partial.slice(1) : partial;
      if (!stripped) return cliSlashCommands.map((c) => c.id);
      const lower = stripped.toLowerCase();
      return cliSlashCommands
        .map((c) => c.id)
        .filter((id) => id.startsWith(lower));
    },
  };
}
