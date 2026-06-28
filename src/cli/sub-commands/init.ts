/**
 * init — `vellum init` scaffolds `.vellum/` configuration directories
 * at the workspace root so MCP servers, recipes, rules, and skills
 * have an obvious place to live before the user knows the layout.
 *
 * Existing files are left untouched; only missing ones get created.
 * Re-runnable as many times as you like.
 */

import fs from 'node:fs';
import path from 'node:path';
import type { DoctorOptions } from '../types';

function ensureDir(dir: string, created: string[]): void {
  if (fs.existsSync(dir)) return;
  fs.mkdirSync(dir, { recursive: true });
  created.push(dir);
}

function ensureFile(file: string, content: string, created: string[]): void {
  if (fs.existsSync(file)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
  created.push(file);
}

const VELLUMIGNORE_TEMPLATE = `# .vellumignore — paths the CLI's @-mention picker and tool
# walkers should skip on top of .gitignore. Same glob syntax as
# .gitignore. Lines starting with # are comments.

# Common heavy / generated artefacts
node_modules/
out/
dist/
build/
.next/
.nuxt/
.cache/
coverage/

# Lock + log files
*.log
*.tmp
`;

const MCP_TEMPLATE = `[]
`;

const RULES_README = `# .vellum/rules/

Path-scoped rules the agent picks up via the system prompt. Each file
is markdown with optional frontmatter:

    ---
    name: tests-belong-with-source
    paths: ["src/**/*.ts"]
    ---

    Co-locate \`*.test.ts\` files next to the source they cover.

Multiple rules per file are allowed; the loader splits on \`---\`
boundaries.
`;

const SKILLS_README = `# .vellum/skills/

Project-local skills. Same format as global skills under
\`~/.vellum/skills/\`. Frontmatter fields:

    ---
    name: my-skill
    description: One-line summary the model picks from
    args:
      - { name: file, required: true }
    ---

    The body is the prompt the skill injects when invoked.
`;

export async function runInit(opts: DoctorOptions): Promise<void> {
  const root = opts.workspace;
  const created: string[] = [];

  ensureDir(path.join(root, '.vellum'), created);
  ensureDir(path.join(root, '.vellum', 'recipes'), created);
  ensureDir(path.join(root, '.vellum', 'skills'), created);
  ensureDir(path.join(root, '.vellum', 'rules'), created);

  ensureFile(path.join(root, '.vellum', 'mcp.json'), MCP_TEMPLATE, created);
  ensureFile(path.join(root, '.vellum', 'rules', 'README.md'), RULES_README, created);
  ensureFile(path.join(root, '.vellum', 'skills', 'README.md'), SKILLS_README, created);
  ensureFile(path.join(root, '.vellumignore'), VELLUMIGNORE_TEMPLATE, created);

  if (created.length === 0) {
    process.stdout.write('Already initialised — every file/dir exists.\n');
  } else {
    process.stdout.write('Initialised Vellum workspace:\n');
    for (const c of created) {
      process.stdout.write(`  + ${path.relative(root, c) || c}\n`);
    }
    process.stdout.write(
      '\nNext: `vellum chat --provider <id> --model <id>` to start an agent session.\n'
    );
  }
  process.exit(0);
}
