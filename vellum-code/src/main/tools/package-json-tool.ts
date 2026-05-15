import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { Tool, ToolContext, ToolResult } from './types';

/**
 * read_package_json — load + parse the workspace's package.json and
 * return a structured summary (name, version, deps, scripts). Saves
 * the model from a read_file + JSON.parse dance, and naturally trims
 * huge dependency blocks to just the keys so the token budget stays
 * reasonable.
 */
export const readPackageJsonTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'read_package_json',
    description: [
      'Load and parse the workspace package.json. Returns name, version,',
      'scripts, and dependency names (not version pins). Use to answer',
      '"which test runner / build tool / packages does this project use?".',
    ].join(' '),
    input_schema: {
      type: 'object',
      properties: {
        include_versions: {
          type: 'boolean',
          description: 'When true, also include the version specifier next to each dep. Default false.',
        },
      },
      required: [],
    },
  },
  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    const root = ctx.workspace.getRoot();
    if (!root) {
      return { content: 'read_package_json: no workspace folder open.', isError: true };
    }
    const includeVersions = input['include_versions'] === true;

    let raw: string;
    try {
      raw = await fs.readFile(path.join(root, 'package.json'), 'utf-8');
    } catch (err) {
      return {
        content: `read_package_json: ${err instanceof Error ? err.message : String(err)}`,
        isError: true,
      };
    }

    let pkg: {
      name?: string;
      version?: string;
      description?: string;
      scripts?: Record<string, string>;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
    };
    try {
      pkg = JSON.parse(raw);
    } catch (err) {
      return {
        content: `read_package_json: package.json is not valid JSON — ${err instanceof Error ? err.message : String(err)}`,
        isError: true,
      };
    }

    const lines: string[] = [];
    if (pkg.name) lines.push(`name: ${pkg.name}`);
    if (pkg.version) lines.push(`version: ${pkg.version}`);
    if (pkg.description) lines.push(`description: ${pkg.description}`);

    const formatDeps = (label: string, deps?: Record<string, string>): void => {
      if (!deps) return;
      const names = Object.keys(deps).sort();
      if (names.length === 0) return;
      lines.push('', `## ${label} (${names.length})`);
      for (const n of names) {
        lines.push(includeVersions ? `- ${n}: ${deps[n]}` : `- ${n}`);
      }
    };

    if (pkg.scripts && Object.keys(pkg.scripts).length > 0) {
      lines.push('', '## scripts');
      for (const [name, body] of Object.entries(pkg.scripts).sort(([a], [b]) => a.localeCompare(b))) {
        lines.push(`- ${name}: ${body}`);
      }
    }

    formatDeps('dependencies', pkg.dependencies);
    formatDeps('devDependencies', pkg.devDependencies);
    formatDeps('peerDependencies', pkg.peerDependencies);

    return { content: lines.join('\n') };
  },
};
