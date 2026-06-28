import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { WorkspaceService } from '../workspace/service';
import type { GitService } from '../git/service';
import type { ProjectDNA } from '@shared/types';

export type { ProjectDNA };

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Detect casing convention of a single filename stem. */
function detectCasing(name: string): 'camelCase' | 'kebab-case' | 'snake_case' | 'PascalCase' | null {
  if (/^[A-Z][a-zA-Z0-9]*$/.test(name)) return 'PascalCase';
  if (/^[a-z][a-zA-Z0-9]*$/.test(name) && /[A-Z]/.test(name)) return 'camelCase';
  if (/^[a-z][a-z0-9]*(-[a-z0-9]+)+$/.test(name)) return 'kebab-case';
  if (/^[a-z][a-z0-9]*(_[a-z0-9]+)+$/.test(name)) return 'snake_case';
  return null;
}

function pluralityWinner<T extends string>(counts: Record<string, number>, fallback: T): T {
  let best: string = fallback;
  let bestCount = 0;
  for (const [k, v] of Object.entries(counts)) {
    if (v > bestCount) { best = k; bestCount = v; }
  }
  return best as T;
}

async function tryReadFile(absPath: string): Promise<string | null> {
  try {
    return await fs.readFile(absPath, 'utf-8');
  } catch {
    return null;
  }
}

async function fileExists(absPath: string): Promise<boolean> {
  try {
    await fs.access(absPath);
    return true;
  } catch {
    return false;
  }
}

// ── DNAScanner ────────────────────────────────────────────────────────────────

export class DNAScanner {
  constructor(
    private readonly workspace: WorkspaceService,
    private readonly git: GitService
  ) {}

  async scan(workspaceRoot: string): Promise<ProjectDNA> {
    const allFiles = await this.workspace.getAllFiles();
    const filePaths = allFiles.map((f) => f.path);

    const [naming, tests, style, stack, deploy, recentPatterns] = await Promise.all([
      this.detectNaming(filePaths),
      this.detectTests(workspaceRoot, filePaths),
      this.detectStyle(workspaceRoot, filePaths),
      this.detectStack(workspaceRoot),
      this.detectDeploy(workspaceRoot),
      this.detectRecentPatterns(workspaceRoot)
    ]);

    return {
      scannedAt: Date.now(),
      workspaceRoot,
      naming,
      tests,
      style,
      stack,
      deploy,
      recentPatterns,
      notes: []
    };
  }

  async save(dna: ProjectDNA): Promise<void> {
    const dir = path.join(dna.workspaceRoot, '.vellum');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'dna.json'), JSON.stringify(dna, null, 2), 'utf-8');
  }

  async load(workspaceRoot: string): Promise<ProjectDNA | null> {
    const content = await tryReadFile(path.join(workspaceRoot, '.vellum', 'dna.json'));
    if (!content) return null;
    try {
      return JSON.parse(content) as ProjectDNA;
    } catch {
      return null;
    }
  }

  // ── Naming ──────────────────────────────────────────────────────────────────

  private detectNaming(filePaths: string[]): ProjectDNA['naming'] {
    const SOURCE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.py', '.go', '.rs', '.cs', '.java']);
    const fileCounts: Record<string, number> = {};
    const componentCounts: Record<string, number> = {};

    for (const p of filePaths) {
      const ext = path.extname(p).toLowerCase();
      if (!SOURCE_EXTS.has(ext)) continue;
      const stem = path.basename(p, ext);
      const casing = detectCasing(stem);
      if (!casing) continue;

      fileCounts[casing] = (fileCounts[casing] ?? 0) + 1;

      // Components heuristic: files in a components/ folder or ending .tsx/.jsx
      const isComponent = p.includes('/components/') || ext === '.tsx' || ext === '.jsx';
      if (isComponent) {
        componentCounts[casing] = (componentCounts[casing] ?? 0) + 1;
      }
    }

    const topFile = pluralityWinner(fileCounts, 'mixed') as ProjectDNA['naming']['files'];
    const topComp = pluralityWinner(componentCounts, 'PascalCase') as ProjectDNA['naming']['components'];

    // Variable naming is approximated by file naming convention for the primary language.
    const variables: ProjectDNA['naming']['variables'] =
      topFile === 'snake_case' ? 'snake_case' :
      topFile === 'camelCase' || topFile === 'PascalCase' || topFile === 'kebab-case' ? 'camelCase' :
      'mixed';

    return { files: topFile, components: topComp, variables };
  }

  // ── Tests ───────────────────────────────────────────────────────────────────

  private async detectTests(root: string, filePaths: string[]): Promise<ProjectDNA['tests']> {
    // Framework: prefer package.json devDependencies
    let framework: ProjectDNA['tests']['framework'] = 'none';
    const pkg = await tryReadFile(path.join(root, 'package.json'));
    if (pkg) {
      try {
        const parsed = JSON.parse(pkg) as Record<string, unknown>;
        const allDeps = {
          ...((parsed['dependencies'] as Record<string, string>) ?? {}),
          ...((parsed['devDependencies'] as Record<string, string>) ?? {})
        };
        if ('vitest' in allDeps) framework = 'vitest';
        else if ('jest' in allDeps) framework = 'jest';
        else if ('mocha' in allDeps) framework = 'mocha';
        else if ('jasmine' in allDeps) framework = 'jasmine';
      } catch { /* ignore */ }
    }
    if (framework === 'none') {
      // Fallback: detect pytest from requirements.txt or pyproject.toml
      const req = await tryReadFile(path.join(root, 'requirements.txt'));
      const pyproj = await tryReadFile(path.join(root, 'pyproject.toml'));
      if ((req && req.includes('pytest')) || (pyproj && pyproj.includes('pytest'))) {
        framework = 'pytest';
      }
    }

    // Location: scan for *.test.* / *.spec.* and __tests__ dirs
    const testFiles = filePaths.filter((p) =>
      /\.(test|spec)\.[a-z]+$/.test(p) || p.includes('__tests__/')
    );

    let location: ProjectDNA['tests']['location'] = 'none' as unknown as ProjectDNA['tests']['location'];
    if (testFiles.length === 0) {
      location = 'co-located'; // assume, or it's effectively no tests
    } else {
      const coLocated = testFiles.filter((p) => {
        const dir = path.dirname(p);
        return !dir.includes('__tests__') && !dir.includes('/test/') && !dir.includes('/tests/');
      });
      const separate = testFiles.filter((p) =>
        p.includes('__tests__/') || p.includes('/test/') || p.includes('/tests/')
      );
      if (coLocated.length > 0 && separate.length > 0) location = 'mixed';
      else if (separate.length > coLocated.length) location = 'separate';
      else location = 'co-located';
    }

    // Pattern
    const hasSpec = testFiles.some((p) => /\.spec\.[a-z]+$/.test(p));
    const hasTests = testFiles.some((p) => p.includes('__tests__/'));
    const pattern =
      hasTests ? '__tests__/**' :
      hasSpec ? '*.spec.ts' :
      testFiles.length > 0 ? '*.test.ts' :
      'none';

    return { framework, location, pattern };
  }

  // ── Style ───────────────────────────────────────────────────────────────────

  private async detectStyle(root: string, filePaths: string[]): Promise<ProjectDNA['style']> {
    // Try .prettierrc variants first.
    const prettierFiles = ['.prettierrc', '.prettierrc.json', '.prettierrc.js', '.prettierrc.cjs', 'prettier.config.js'];
    for (const pf of prettierFiles) {
      const raw = await tryReadFile(path.join(root, pf));
      if (raw) {
        try {
          const cfg = JSON.parse(raw) as Record<string, unknown>;
          return {
            indent: cfg['useTabs'] === true ? 'tab' : cfg['tabWidth'] === 4 ? '4-space' : '2-space',
            semicolons: cfg['semi'] === false ? 'never' : 'always',
            quotes: cfg['singleQuote'] === true ? 'single' : 'double',
            trailingComma:
              cfg['trailingComma'] === 'all' ? 'all' :
              cfg['trailingComma'] === 'none' ? 'none' : 'es5',
            lineLength: typeof cfg['printWidth'] === 'number' ? cfg['printWidth'] : 80
          };
        } catch { /* not valid JSON */ }
      }
    }

    // Try .editorconfig
    const editorconfig = await tryReadFile(path.join(root, '.editorconfig'));
    if (editorconfig) {
      const indentStyle = /indent_style\s*=\s*tab/i.test(editorconfig) ? 'tab' :
                          /indent_size\s*=\s*4/i.test(editorconfig) ? '4-space' : '2-space';
      return {
        indent: indentStyle,
        semicolons: 'always',
        quotes: 'single',
        trailingComma: 'es5',
        lineLength: 80
      };
    }

    // Sample up to 10 source files.
    const SOURCE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx']);
    const candidates = filePaths
      .filter((p) => SOURCE_EXTS.has(path.extname(p).toLowerCase()))
      .slice(0, 10);

    const indentCounts: Record<string, number> = {};
    const semiCounts: Record<string, number> = {};
    const quoteCounts: Record<string, number> = {};

    for (const rel of candidates) {
      const content = await tryReadFile(path.join(root, rel));
      if (!content) continue;
      const lines = content.split('\n').slice(0, 100);

      // Indent
      for (const line of lines) {
        if (line.startsWith('\t')) { indentCounts['tab'] = (indentCounts['tab'] ?? 0) + 1; break; }
        if (line.startsWith('    ')) { indentCounts['4-space'] = (indentCounts['4-space'] ?? 0) + 1; break; }
        if (line.startsWith('  ')) { indentCounts['2-space'] = (indentCounts['2-space'] ?? 0) + 1; break; }
      }

      // Semicolons: count statement-ending semicolons vs lines without
      const semiLines = lines.filter((l) => /[^;]\s*;(\s*\/\/.*)?$/.test(l)).length;
      const noSemiLines = lines.filter((l) => /[^{;,]\s*$/.test(l) && l.trim().length > 0).length;
      if (semiLines > noSemiLines) semiCounts['always'] = (semiCounts['always'] ?? 0) + 1;
      else semiCounts['never'] = (semiCounts['never'] ?? 0) + 1;

      // Quotes
      const singleCount = (content.match(/'/g) ?? []).length;
      const doubleCount = (content.match(/"/g) ?? []).length;
      if (singleCount > doubleCount) quoteCounts['single'] = (quoteCounts['single'] ?? 0) + 1;
      else quoteCounts['double'] = (quoteCounts['double'] ?? 0) + 1;
    }

    return {
      indent: pluralityWinner(indentCounts, '2-space') as ProjectDNA['style']['indent'],
      semicolons: pluralityWinner(semiCounts, 'always') as ProjectDNA['style']['semicolons'],
      quotes: pluralityWinner(quoteCounts, 'single') as ProjectDNA['style']['quotes'],
      trailingComma: 'es5',
      lineLength: 80
    };
  }

  // ── Stack ───────────────────────────────────────────────────────────────────

  private async detectStack(root: string): Promise<ProjectDNA['stack']> {
    // Package manager: lock file wins.
    const packageManager: ProjectDNA['stack']['packageManager'] =
      await fileExists(path.join(root, 'bun.lockb')) ? 'bun' :
      await fileExists(path.join(root, 'pnpm-lock.yaml')) ? 'pnpm' :
      await fileExists(path.join(root, 'yarn.lock')) ? 'yarn' :
      'npm';

    let primaryLanguage = 'JavaScript';
    let framework: string | undefined;
    let buildTool: string | undefined;
    let runtime: string | undefined;

    const pkg = await tryReadFile(path.join(root, 'package.json'));
    if (pkg) {
      try {
        const parsed = JSON.parse(pkg) as Record<string, unknown>;
        const allDeps: Record<string, string> = {
          ...((parsed['dependencies'] as Record<string, string>) ?? {}),
          ...((parsed['devDependencies'] as Record<string, string>) ?? {})
        };

        // Primary language
        if ('typescript' in allDeps || await fileExists(path.join(root, 'tsconfig.json'))) {
          primaryLanguage = 'TypeScript';
        }

        // Framework
        if ('next' in allDeps) framework = 'Next.js';
        else if ('react' in allDeps) framework = 'React';
        else if ('vue' in allDeps) framework = 'Vue';
        else if ('svelte' in allDeps) framework = 'Svelte';
        else if ('express' in allDeps) framework = 'Express';
        else if ('fastify' in allDeps) framework = 'Fastify';
        else if ('hono' in allDeps) framework = 'Hono';
        else if ('@nestjs/core' in allDeps) framework = 'NestJS';
        else if ('electron' in allDeps) framework = 'Electron';

        // Build tool
        if ('vite' in allDeps) buildTool = 'vite';
        else if ('webpack' in allDeps) buildTool = 'webpack';
        else if ('esbuild' in allDeps) buildTool = 'esbuild';
        else if ('parcel' in allDeps) buildTool = 'parcel';
        else if ('rollup' in allDeps) buildTool = 'rollup';
        else if ('turbo' in allDeps) buildTool = 'turbo';

        // Runtime
        if ('bun' in allDeps || packageManager === 'bun') runtime = 'bun';
        else if ('deno' in allDeps) runtime = 'deno';
        else runtime = 'node';
      } catch { /* invalid json */ }
    } else {
      // Non-JS project detection
      if (await fileExists(path.join(root, 'pyproject.toml')) ||
          await fileExists(path.join(root, 'setup.py'))) {
        primaryLanguage = 'Python';
      } else if (await fileExists(path.join(root, 'Cargo.toml'))) {
        primaryLanguage = 'Rust';
      } else if (await fileExists(path.join(root, 'go.mod'))) {
        primaryLanguage = 'Go';
      }
    }

    return { primaryLanguage, framework, buildTool, packageManager, runtime };
  }

  // ── Deploy ──────────────────────────────────────────────────────────────────

  private async detectDeploy(root: string): Promise<ProjectDNA['deploy']> {
    const ghWorkflowsDir = path.join(root, '.github', 'workflows');
    const cisays: string[] = [];
    let hasGitHubActions = false;

    try {
      const entries = await fs.readdir(ghWorkflowsDir);
      const yamlFiles = entries.filter((e) => e.endsWith('.yml') || e.endsWith('.yaml'));
      if (yamlFiles.length > 0) {
        hasGitHubActions = true;
        for (const yf of yamlFiles.slice(0, 3)) {
          const content = await tryReadFile(path.join(ghWorkflowsDir, yf));
          if (content) {
            const firstLine = content.split('\n').find((l) => l.trim().length > 0) ?? '';
            cisays.push(`${yf}: ${firstLine.trim()}`);
          }
        }
      }
    } catch { /* no workflows dir */ }

    const [hasDockerfile, hasVercel, hasNetlify] = await Promise.all([
      fileExists(path.join(root, 'Dockerfile')),
      fileExists(path.join(root, 'vercel.json')),
      fileExists(path.join(root, 'netlify.toml'))
    ]);

    return { hasGitHubActions, hasDockerfile, hasVercel, hasNetlify, cisays };
  }

  // ── Recent patterns ─────────────────────────────────────────────────────────

  private async detectRecentPatterns(root: string): Promise<ProjectDNA['recentPatterns']> {
    try {
      const git = this.git.for(root);

      // Last 50 commits one-liner for prefix counts.
      const logResult = await git.log(['--oneline', '-n', '50']);
      const messages = logResult.all.map((c) => c.message.toLowerCase());

      const fixCommitsCount = messages.filter((m) => /^fix[:(]/.test(m) || m.startsWith('fix ')).length;
      const refactorCommitsCount = messages.filter((m) => /^refactor[:(]/.test(m) || m.startsWith('refactor')).length;
      const featCommitsCount = messages.filter((m) => /^feat[:(]/.test(m) || m.startsWith('feat ')).length;

      // Top-touched files via name-only log of last 100 commits.
      const nameOnlyResult = await git.raw(['log', '--name-only', '--pretty=format:', '-n', '100']);
      const fileHits: Record<string, number> = {};
      for (const line of nameOnlyResult.split('\n')) {
        const trimmed = line.trim();
        if (trimmed.length > 0 && !trimmed.startsWith('diff') && trimmed.includes('.')) {
          fileHits[trimmed] = (fileHits[trimmed] ?? 0) + 1;
        }
      }

      const topFiles = Object.entries(fileHits)
        .sort(([, a], [, b]) => b - a)
        .slice(0, 10)
        .map(([p, commitCount]) => ({ path: p, commitCount }));

      return { fixCommitsCount, refactorCommitsCount, featCommitsCount, topFiles };
    } catch {
      // Not a git repo or git unavailable.
      return { fixCommitsCount: 0, refactorCommitsCount: 0, featCommitsCount: 0, topFiles: [] };
    }
  }
}
