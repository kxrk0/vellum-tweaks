import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { Tool } from './types';

/* ------------------------------------------------------------------ */
/* npm_search                                                           */
/* ------------------------------------------------------------------ */

interface NpmSearchObject {
  package: {
    name: string;
    version: string;
    description?: string;
    links?: { homepage?: string };
  };
}

interface NpmSearchResponse {
  objects: NpmSearchObject[];
}

export const npmSearchTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'npm_search',
    description:
      'Search the npm registry for packages matching a query. Returns name, version, description, and homepage for the top results.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query (package name, keyword, etc.).' },
        limit: { type: 'number', description: 'Max results to return (default 10, max 20).' }
      },
      required: ['query']
    }
  },
  async execute(input) {
    const query = String(input['query']).trim();
    const limit = Math.min(20, Math.max(1, Number(input['limit'] ?? 10)));

    let data: NpmSearchResponse;
    try {
      const url = `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(query)}&size=${limit}`;
      const res = await fetch(url);
      if (!res.ok) {
        return {
          content: `npm registry returned HTTP ${res.status} for query "${query}".`,
          isError: true
        };
      }
      data = (await res.json()) as NpmSearchResponse;
    } catch (err) {
      return {
        content: `Failed to reach npm registry: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }

    if (!data.objects || data.objects.length === 0) {
      return { content: `No npm packages found for "${query}".` };
    }

    const lines = data.objects.map(({ package: pkg }) => {
      const desc = pkg.description ? ` - ${pkg.description}` : '';
      const home = pkg.links?.homepage ? `\n  ${pkg.links.homepage}` : '';
      return `${pkg.name}@${pkg.version}${desc}${home}`;
    });

    return { content: lines.join('\n') };
  }
};

/* ------------------------------------------------------------------ */
/* Helpers shared by install + uninstall                               */
/* ------------------------------------------------------------------ */

/** Read package.json from workspace root. Returns empty string if missing. */
async function readPackageJson(root: string): Promise<string> {
  try {
    return await fs.readFile(path.join(root, 'package.json'), 'utf-8');
  } catch {
    return '';
  }
}

/**
 * Produce a proposed package.json string that adds the given packages to
 * `dependencies` or `devDependencies`. This is a best-effort text preview
 * for the diff overlay — the real install is done by npm itself.
 */
function buildProposedAddition(current: string, packages: string[], dev: boolean): string {
  if (!current) {
    // No package.json yet — synthesise a minimal one.
    const key = dev ? 'devDependencies' : 'dependencies';
    const deps = Object.fromEntries(packages.map((p) => [p, '*']));
    return JSON.stringify({ [key]: deps }, null, 2);
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(current) as Record<string, unknown>;
  } catch {
    return current; // unparseable — leave as-is in diff
  }

  const key = dev ? 'devDependencies' : 'dependencies';
  const existing = (parsed[key] as Record<string, string> | undefined) ?? {};
  for (const pkg of packages) {
    const [name] = pkg.split('@') as [string];
    existing[name] = '*';
  }
  parsed[key] = existing;
  return JSON.stringify(parsed, null, 2);
}

/**
 * Produce a proposed package.json that removes the listed packages from
 * both `dependencies` and `devDependencies`.
 */
function buildProposedRemoval(current: string, packages: string[]): string {
  if (!current) return '';

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(current) as Record<string, unknown>;
  } catch {
    return current;
  }

  for (const key of ['dependencies', 'devDependencies'] as const) {
    const block = parsed[key] as Record<string, string> | undefined;
    if (!block) continue;
    for (const pkg of packages) {
      const [name] = pkg.split('@') as [string];
      delete block[name];
    }
    if (Object.keys(block).length === 0) {
      delete parsed[key];
    }
  }
  return JSON.stringify(parsed, null, 2);
}

/* ------------------------------------------------------------------ */
/* npm_install                                                          */
/* ------------------------------------------------------------------ */

export const npmInstallTool: Tool = {
  capability: 'execute',
  destructive: true,
  definition: {
    name: 'npm_install',
    description:
      'Install npm packages in the current workspace. Shows a diff preview of package.json before running npm install. Packages are added to dependencies unless dev is true.',
    input_schema: {
      type: 'object',
      properties: {
        packages: {
          type: 'array',
          items: { type: 'string' },
          description: 'Package names (optionally with @version, e.g. "lodash@4.17.21").'
        },
        dev: {
          type: 'boolean',
          description: 'If true, adds to devDependencies (--save-dev). Default false.'
        }
      },
      required: ['packages']
    }
  },
  async execute(input, ctx) {
    const packages = (input['packages'] as string[]).filter(Boolean);
    const dev = Boolean(input['dev'] ?? false);

    if (packages.length === 0) {
      return { content: 'No packages specified.', isError: true };
    }

    const root = ctx.workspace.getRoot() ?? process.cwd();
    const current = await readPackageJson(root);
    const proposed = buildProposedAddition(current, packages, dev);
    const pkgJsonPath = 'package.json';

    const response = await ctx.requestDiffApproval({
      path: pkgJsonPath,
      current,
      proposed,
      kind: current ? 'overwrite' : 'create',
      reason: `npm install ${dev ? '--save-dev ' : ''}${packages.join(' ')}`
    });

    if (response.decision === 'reject') {
      return { content: 'User rejected the npm install.', isError: true };
    }

    const devFlag = dev ? '--save-dev ' : '';
    const cmd = `npm install ${devFlag}${packages.join(' ')}`;
    const { code, output } = await ctx.terminal.run(cmd, root);

    if (code !== 0 && code !== null) {
      return {
        content: `npm install exited with code ${code}.\n\n${output || '(no output)'}`,
        isError: true
      };
    }

    return { content: output || '(no output)' };
  }
};

/* ------------------------------------------------------------------ */
/* npm_uninstall                                                        */
/* ------------------------------------------------------------------ */

export const npmUninstallTool: Tool = {
  capability: 'execute',
  destructive: true,
  definition: {
    name: 'npm_uninstall',
    description:
      'Uninstall npm packages from the current workspace. Shows a diff preview of package.json before running npm uninstall.',
    input_schema: {
      type: 'object',
      properties: {
        packages: {
          type: 'array',
          items: { type: 'string' },
          description: 'Package names to uninstall (without version specifier).'
        }
      },
      required: ['packages']
    }
  },
  async execute(input, ctx) {
    const packages = (input['packages'] as string[]).filter(Boolean);

    if (packages.length === 0) {
      return { content: 'No packages specified.', isError: true };
    }

    const root = ctx.workspace.getRoot() ?? process.cwd();
    const current = await readPackageJson(root);
    const proposed = buildProposedRemoval(current, packages);
    const pkgJsonPath = 'package.json';

    const response = await ctx.requestDiffApproval({
      path: pkgJsonPath,
      current,
      proposed,
      kind: 'overwrite',
      reason: `npm uninstall ${packages.join(' ')}`
    });

    if (response.decision === 'reject') {
      return { content: 'User rejected the npm uninstall.', isError: true };
    }

    const cmd = `npm uninstall ${packages.join(' ')}`;
    const { code, output } = await ctx.terminal.run(cmd, root);

    if (code !== 0 && code !== null) {
      return {
        content: `npm uninstall exited with code ${code}.\n\n${output || '(no output)'}`,
        isError: true
      };
    }

    return { content: output || '(no output)' };
  }
};
