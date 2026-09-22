/**
 * What `vellum mcp add` decides, lifted out of the command that does it.
 *
 * Both documented forms were impossible. The handler scanned `opts.args` for
 * `--command`, but cac parses a `--flag` as an OPTION, finds it unregistered
 * on the `mcp` command, and throws in `checkUnknownOptions` before any action
 * runs — so `vellum mcp add probe --command "node"`, which is the usage line
 * the command prints about ITSELF, answered `unknown option` and wrote
 * nothing. There was no way to add an MCP server from the CLI.
 *
 * The parser is the fix: `index.ts` declares `--command` and `--url` now, so
 * cac hands them over instead of refusing them. The server's own argv follows
 * a `--` separator, which cac collects verbatim — flags included, which the
 * old code could not do:
 *
 *   server.args = opts.args.slice(cmdIdx + 2).filter((a) => !a.startsWith('--'))
 *
 * would have stored `npx -y pkg --port 3000` as `-y pkg 3000` and launched
 * the server with a bare number where a port flag belonged.
 *
 * Pure, and separate from `runMcp` for the reason `planTrust` is: that
 * function calls `process.exit` on every branch, so the decision cannot be
 * asked a question while it lives there.
 */

export interface McpServerSpec {
  name: string;
  command?: string;
  args?: string[];
  url?: string;
  enabled?: boolean;
}

export interface McpAddInput {
  /** `--command <bin>` — a stdio server. */
  command?: string;
  /** `--url <url>` — an http/sse server. */
  url?: string;
  /** Everything after `--`: the server's own argv, verbatim. */
  rest?: readonly string[];
}

export type McpAddOutcome =
  | { kind: 'server'; server: McpServerSpec }
  | { kind: 'error'; message: string };

export const MCP_ADD_USAGE =
  'Usage: vellum mcp add <name> --command <bin> [-- ...server args]\n' +
  '       vellum mcp add <name> --url https://…/mcp';

export function planMcpAdd(rawName: string, input: McpAddInput): McpAddOutcome {
  const name = rawName.trim();
  if (!name) return { kind: 'error', message: MCP_ADD_USAGE };

  const command = input.command?.trim();
  const url = input.url?.trim();
  const rest = [...(input.rest ?? [])];

  if (command && url) {
    // Named rather than resolved in silence: one of the two is being ignored,
    // and which one is not something a user should have to discover from the
    // file afterwards.
    return {
      kind: 'error',
      message: `Give --command or --url, not both — "${name}" named both.`,
    };
  }

  if (command) {
    return { kind: 'server', server: { name, enabled: true, command, args: rest } };
  }

  if (url) {
    if (rest.length > 0) {
      // A `--` block is the stdio server's argv. With a URL there is no
      // process to pass it to, and dropping it would be the silent-loss bug
      // this file exists to remove.
      return {
        kind: 'error',
        message: `--url takes no argument list; "${rest.join(' ')}" has nothing to run.`,
      };
    }
    return { kind: 'server', server: { name, enabled: true, url } };
  }

  return { kind: 'error', message: MCP_ADD_USAGE };
}
