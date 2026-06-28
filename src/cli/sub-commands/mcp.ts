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

export interface McpOptions {
  action: string;
  args: string[];
  workspace: string;
  global?: boolean;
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
      const name = opts.args[0];
      if (!name) {
        process.stderr.write('Usage: vellum mcp add <name> --command "..." [args...]\n');
        process.exit(1);
      }
      const cmdIdx = opts.args.indexOf('--command');
      const urlIdx = opts.args.indexOf('--url');
      const server: McpServer = { name, enabled: true };
      if (cmdIdx >= 0) {
        server.command = opts.args[cmdIdx + 1];
        server.args = opts.args.slice(cmdIdx + 2).filter((a) => !a.startsWith('--'));
      } else if (urlIdx >= 0) {
        server.url = opts.args[urlIdx + 1];
      } else {
        process.stderr.write('Usage: vellum mcp add <name> --command "..." [args...]\n');
        process.stderr.write('       vellum mcp add <name> --url "https://…"\n');
        process.exit(1);
      }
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
      process.stderr.write('Usage: vellum mcp <list|add|remove>\n');
      process.exit(1);
  }
}
