/**
 * mcp — `vellum mcp <add|remove|list>` for managing the
 * `.vellum/mcp.json` config from outside the REPL.
 *
 * Config is workspace-scoped by default (one file per repo); pass
 * `--global` to target `~/.vellum/cli/mcp.json` instead.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { planMcpAdd, MCP_ADD_USAGE } from './mcp-add';

export interface McpOptions {
  action: string;
  args: string[];
  workspace: string;
  global?: boolean;
  /** `--command <bin>` — declared on the command so cac forwards it. */
  command?: string;
  /** `--url <url>` — the same. */
  url?: string;
  /** Everything after `--`: the stdio server's own argv, verbatim. */
  rest?: string[];
}

interface McpServer {
  name: string;
  command?: string;
  args?: string[];
  url?: string;
  enabled?: boolean;
}

function configPath(opts: McpOptions): string {
  if (opts.global) return path.join(os.homedir(), '.vellum', 'cli', 'mcp.json');
  return path.join(opts.workspace, '.vellum', 'mcp.json');
}

function readServers(p: string): McpServer[] {
  try {
    const raw = fs.readFileSync(p, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as McpServer[]) : [];
  } catch {
    return [];
  }
}

function writeServers(p: string, servers: McpServer[]): void {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(servers, null, 2), 'utf8');
}

export async function runMcp(opts: McpOptions): Promise<void> {
  const file = configPath(opts);
  const servers = readServers(file);

  switch (opts.action) {
    case 'list': {
      if (servers.length === 0) {
        process.stdout.write(`(no servers configured at ${file})\n`);
      } else {
        for (const s of servers) {
          const transport = s.url ? `sse: ${s.url}` : `stdio: ${s.command} ${(s.args ?? []).join(' ')}`;
          process.stdout.write(`  ${s.name}  ${s.enabled === false ? '[disabled]' : ''}  ${transport}\n`);
        }
      }
      process.exit(0);
      break;
    }
    case 'add': {
      const outcome = planMcpAdd(opts.args[0] ?? '', {
        ...(opts.command !== undefined ? { command: opts.command } : {}),
        ...(opts.url !== undefined ? { url: opts.url } : {}),
        rest: opts.rest ?? [],
      });
      if (outcome.kind === 'error') {
        process.stderr.write(`${outcome.message}\n`);
        process.exit(1);
      }
      const server = outcome.server;
      const name = server.name;
      const next = servers.filter((s) => s.name !== name);
      next.push(server);
      writeServers(file, next);
      process.stdout.write(`added '${name}' to ${file}\n`);
      process.exit(0);
      break;
    }
    case 'remove': {
      const name = opts.args[0];
      if (!name) {
        process.stderr.write('Usage: vellum mcp remove <name>\n');
        process.exit(1);
      }
      const before = servers.length;
      const next = servers.filter((s) => s.name !== name);
      if (next.length === before) {
        process.stderr.write(`no server named '${name}' in ${file}\n`);
        process.exit(1);
      }
      writeServers(file, next);
      process.stdout.write(`removed '${name}' from ${file}\n`);
      process.exit(0);
      break;
    }
    default:
      process.stderr.write(`Usage: vellum mcp <list|add|remove>\n${MCP_ADD_USAGE}\n`);
      process.exit(1);
  }
}
