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

const TASTE_TEMPLATE = `# Design taste profile

Your aesthetic standards, in your own words. The agent injects this file
into its system prompt and judges UI work — including screenshots of the
running app — against it before calling anything done. Replace the
examples below with what YOU consider good.

## Palette
- Example: never raw saturated colors; mix every hue with slate/gray.
- Example: near-black backgrounds (#0d1117 family), warm off-whites.

## Typography
- Example: mixed weights (800 display / 400-500 body), line-height 1.6+.

## Motion
- Example: transitions 300ms+, respect prefers-reduced-motion,
  no animation on static content.

## Banned
- Example: emoji in UI text, uniform-brightness gradients, magic numbers
  instead of design tokens.
`;

const ENV_TEMPLATE = `# .vellum/env.yaml — environment manifest for agent runs.
#
# setup:        commands run inside a fresh worktree before a background
#               task starts (install deps, generate code).
# allowedHosts: hosts the agent may reach beyond the privacy allowlist —
#               including LOCAL hosts for take_screenshot, e.g. your dev
#               server, which is otherwise blocked as loopback.
# env:          extra environment variables for setup + task commands.
#
# Everything is optional. Delete what you don't use.

# setup:
#   - npm install
# allowedHosts:
#   - localhost:5173
# env:
#   NODE_ENV: development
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
  ensureFile(path.join(root, '.vellum', 'taste.md'), TASTE_TEMPLATE, created);
  ensureFile(path.join(root, '.vellum', 'env.yaml'), ENV_TEMPLATE, created);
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
