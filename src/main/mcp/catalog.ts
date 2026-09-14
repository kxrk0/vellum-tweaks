import type { McpCatalogEntry } from '@shared/types';
import type { MCPServerConfig } from './manager';

/**
 * Recommended MCP servers, bundled with the app.
 *
 * This is NOT the plugin marketplace: an MCP server is a config entry, not a
 * tarball, so there is nothing to download and nothing to checksum. Installing
 * one writes it into `mcp.json` and nothing else.
 *
 * A credential is named here, never inlined — the value written to the config
 * is the `${secret:…}` placeholder, resolved at spawn from the SecretStore (or,
 * for GitHub, from the gh CLI's own keyring). The config file stays safe to
 * commit, which matters because `.vellum/mcp.json` lives in the repository.
 */
export const MCP_CATALOG: McpCatalogEntry[] = [
  {
    id: 'github',
    name: 'GitHub',
    description:
      "GitHub's own hosted MCP server: issues, pull requests, code search, " +
      'Actions and releases as tools. Uses your GitHub sign-in — no Docker, ' +
      'nothing to install.',
    publisher: 'GitHub',
    homepage: 'https://github.com/github/github-mcp-server',
    // transport/url ride in args for the http entries: the catalog shape is
    // command-first because most servers are stdio, and a URL in `args[0]`
    // with command 'http' is how the installer tells the two apart.
    command: 'http',
    args: ['https://api.githubcopilot.com/mcp/'],
    secretEnv: { Authorization: 'github:token' },
    tags: ['git', 'github', 'official']
  }
];

export function catalogEntry(id: string): McpCatalogEntry | null {
  return MCP_CATALOG.find((e) => e.id === id) ?? null;
}

/**
 * Turn a catalog entry into a runnable server config. HTTP entries carry
 * their credential as an Authorization header, stdio entries as env vars;
 * both hold a `${secret:…}` placeholder, so what lands on disk is the SHAPE
 * of the secret and not the secret.
 */
export function entryToServerConfig(entry: McpCatalogEntry): MCPServerConfig {
  if (entry.command === 'http' || entry.command === 'sse') {
    const headers: Record<string, string> = {};
    for (const [header, key] of Object.entries(entry.secretEnv ?? {})) {
      headers[header] =
        header.toLowerCase() === 'authorization' ? `Bearer \${secret:${key}}` : `\${secret:${key}}`;
    }
    return {
      name: entry.id,
      transport: entry.command,
      url: entry.args[0],
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
      enabled: true
    };
  }
  const env: Record<string, string> = {};
  for (const [name, key] of Object.entries(entry.secretEnv ?? {})) {
    env[name] = `\${secret:${key}}`;
  }
  return {
    name: entry.id,
    transport: 'stdio',
    command: entry.command,
    args: entry.args,
    ...(Object.keys(env).length > 0 ? { env } : {}),
    enabled: true
  };
}
