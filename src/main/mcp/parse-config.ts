import type { MCPServerConfig } from './manager';

/**
 * Parse the raw `mcp.json` text into a server-config list. Accepts two shapes:
 *
 *  1. Vellum's native array — `[{ name, transport, command, …, enabled }, …]`.
 *  2. The de-facto-standard Claude-Desktop / Cursor OBJECT —
 *     `{ "mcpServers": { "<name>": { command, args?, env? } | { url } } }` —
 *     which is what most users already have and copy across tools. It's
 *     translated to the native shape (stdio when a `command` is present, sse
 *     when a `url` is; a Cursor-style `disabled: true` maps to `enabled:false`).
 *
 * Anything else (a bare object, non-object JSON, or a syntax error) degrades to
 * an empty list rather than throwing — the loader treats malformed config the
 * same as no config. (Before this, a non-array crashed `loadConfig` on `.find`.)
 */
export function parseMcpConfig(raw: string): MCPServerConfig[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  if (Array.isArray(parsed)) return parsed as MCPServerConfig[];

  if (parsed && typeof parsed === 'object') {
    const servers = (parsed as { mcpServers?: unknown }).mcpServers;
    if (servers && typeof servers === 'object' && !Array.isArray(servers)) {
      return translateMcpServersObject(servers as Record<string, unknown>);
    }
  }

  return [];
}

function isStringRecord(v: unknown): v is Record<string, string> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  return Object.values(v as Record<string, unknown>).every((x) => typeof x === 'string');
}

function translateMcpServersObject(servers: Record<string, unknown>): MCPServerConfig[] {
  const out: MCPServerConfig[] = [];

  for (const [name, raw] of Object.entries(servers)) {
    if (!raw || typeof raw !== 'object') continue;
    const def = raw as {
      command?: unknown;
      args?: unknown;
      env?: unknown;
      url?: unknown;
      headers?: unknown;
      type?: unknown;
      disabled?: unknown;
    };
    const enabled = def.disabled !== true;
    const args = Array.isArray(def.args)
      ? def.args.filter((a): a is string => typeof a === 'string')
      : undefined;
    const env = isStringRecord(def.env) ? def.env : undefined;

    const headers = isStringRecord(def.headers) ? def.headers : undefined;

    if (typeof def.command === 'string' && def.command) {
      out.push({ name, transport: 'stdio', command: def.command, args, env, enabled });
    } else if (typeof def.url === 'string' && def.url) {
      // `type` is how every other host spells the remote transport. Streamable
      // HTTP is the one hosted servers speak today; a bare url with no type
      // stays SSE, which is what the older configs in the wild mean.
      const remote =
        def.type === 'http' || def.type === 'streamable-http' || def.type === 'streamableHttp'
          ? 'http'
          : 'sse';
      out.push({ name, transport: remote, url: def.url, headers, enabled });
    }
    // Neither a command nor a url — not a runnable server; skip it.
  }

  return out;
}
