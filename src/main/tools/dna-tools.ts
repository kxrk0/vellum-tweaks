import type { Tool, ToolContext } from './types';
import type { DNAScanner, ProjectDNA } from '../dna/scanner';

// ── Helper: require dnaScanner in ctx ────────────────────────────────────────

function requireDna(ctx: ToolContext): { dnaScanner: DNAScanner; root: string } {
  const root = ctx.workspace.getRoot();
  if (!root) throw new Error('No workspace folder open.');
  if (!ctx.dnaScanner) throw new Error('DNAScanner not wired into ToolContext.');
  return { dnaScanner: ctx.dnaScanner, root };
}

// ── Markdown summary ─────────────────────────────────────────────────────────

function dnaToMarkdown(dna: ProjectDNA): string {
  const lines: string[] = [
    `## Project DNA — ${dna.workspaceRoot}`,
    `_Scanned ${new Date(dna.scannedAt).toISOString()}_`,
    ``,
    `### Stack`,
    `- Language: **${dna.stack.primaryLanguage}**`,
    `- Framework: ${dna.stack.framework ?? '—'}`,
    `- Build tool: ${dna.stack.buildTool ?? '—'}`,
    `- Package manager: ${dna.stack.packageManager}`,
    `- Runtime: ${dna.stack.runtime ?? '—'}`,
    ``,
    `### Naming`,
    `- Files: ${dna.naming.files}`,
    `- Components: ${dna.naming.components}`,
    `- Variables: ${dna.naming.variables}`,
    ``,
    `### Code Style`,
    `- Indent: ${dna.style.indent}`,
    `- Quotes: ${dna.style.quotes}`,
    `- Semicolons: ${dna.style.semicolons}`,
    `- Trailing comma: ${dna.style.trailingComma}`,
    `- Max line length: ${dna.style.lineLength}`,
    ``,
    `### Tests`,
    `- Framework: ${dna.tests.framework}`,
    `- Location: ${dna.tests.location}`,
    `- Pattern: \`${dna.tests.pattern}\``,
    ``,
    `### Deployment`,
    `- GitHub Actions: ${dna.deploy.hasGitHubActions ? 'yes' : 'no'}`,
    `- Dockerfile: ${dna.deploy.hasDockerfile ? 'yes' : 'no'}`,
    `- Vercel: ${dna.deploy.hasVercel ? 'yes' : 'no'}`,
    `- Netlify: ${dna.deploy.hasNetlify ? 'yes' : 'no'}`
  ];

  if (dna.deploy.cisays.length > 0) {
    lines.push(...dna.deploy.cisays.map((l) => `  - ${l}`));
  }

  lines.push('');
  lines.push('### Recent Git Patterns (last 100 commits)');
  lines.push(`- feat: ${dna.recentPatterns.featCommitsCount}`);
  lines.push(`- fix: ${dna.recentPatterns.fixCommitsCount}`);
  lines.push(`- refactor: ${dna.recentPatterns.refactorCommitsCount}`);

  if (dna.recentPatterns.topFiles.length > 0) {
    lines.push('');
    lines.push('**Most-touched files:**');
    for (const f of dna.recentPatterns.topFiles.slice(0, 5)) {
      lines.push(`- \`${f.path}\` (${f.commitCount} commits)`);
    }
  }

  if (dna.notes.length > 0) {
    lines.push('');
    lines.push('### Notes');
    lines.push(...dna.notes.map((n) => `- ${n}`));
  }

  return lines.join('\n');
}

// ── analyze_project ───────────────────────────────────────────────────────────

export const analyzeProjectTool: Tool = {
  capability: 'execute',
  destructive: false,
  definition: {
    name: 'analyze_project',
    description:
      'Scan the current workspace and auto-detect project conventions: naming style, test setup, code style, stack, deploy config, and git activity. Saves results to .vellum/dna.json and returns a markdown summary.',
    input_schema: {
      type: 'object',
      properties: {},
      required: []
    }
  },
  async execute(_input, ctx) {
    const { dnaScanner, root } = requireDna(ctx);
    const dna = await dnaScanner.scan(root);
    await dnaScanner.save(dna);
    return { content: dnaToMarkdown(dna) };
  }
};

// ── update_dna ────────────────────────────────────────────────────────────────

type DnaSectionKey = 'naming' | 'tests' | 'style' | 'stack' | 'deploy' | 'recentPatterns';

const VALID_SECTIONS = new Set<DnaSectionKey>([
  'naming', 'tests', 'style', 'stack', 'deploy', 'recentPatterns'
]);

export const updateDnaTool: Tool = {
  capability: 'execute',
  destructive: false,
  definition: {
    name: 'update_dna',
    description:
      'Refresh one section of the project DNA and merge it into .vellum/dna.json. Omit `section` to re-scan everything.',
    input_schema: {
      type: 'object',
      properties: {
        section: {
          type: 'string',
          enum: ['naming', 'tests', 'style', 'stack', 'deploy', 'recentPatterns'],
          description: 'Which section to refresh. Omit to re-scan all.'
        }
      },
      required: []
    }
  },
  async execute(input, ctx) {
    const { dnaScanner, root } = requireDna(ctx);

    const rawSection = input['section'];
    const section: DnaSectionKey | undefined =
      typeof rawSection === 'string' && VALID_SECTIONS.has(rawSection as DnaSectionKey)
        ? (rawSection as DnaSectionKey)
        : undefined;

    if (!section) {
      // Full re-scan
      const dna = await dnaScanner.scan(root);
      await dnaScanner.save(dna);
      return { content: dnaToMarkdown(dna) };
    }

    // Partial refresh: load existing, re-scan full, merge section.
    const existing = await dnaScanner.load(root);
    const fresh = await dnaScanner.scan(root);

    const merged: ProjectDNA = existing
      ? { ...existing, [section]: fresh[section], scannedAt: fresh.scannedAt }
      : fresh;

    await dnaScanner.save(merged);
    return {
      content: `Updated section \`${section}\`.\n\n${dnaToMarkdown(merged)}`
    };
  }
};
