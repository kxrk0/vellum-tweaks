// Guard: every bare package imported by the MAIN/PRELOAD process must be a
// production dependency (and, when also pinned in devDependencies, the two
// ranges must agree on the installed version).
//
// Why: electron-vite externalises node_modules for the main bundle, and
// electron-builder only packs `dependencies` into the asar. A package that
// works in dev because it happens to be hoisted (a transitive dep, or a
// devDependency) is silently ABSENT from the installed app — the packaged
// build then dies at boot with "Cannot find module 'x'". This exact class
// shipped twice in one day (jsdom: duplicated dep/devDep entries with
// conflicting majors; chokidar: transitive-only via tailwindcss).
//
// Renderer imports are exempt — vite bundles them.

import fs from 'node:fs';
import path from 'node:path';
import { builtinModules } from 'node:module';

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const deps = pkg.dependencies ?? {};
const devDeps = pkg.devDependencies ?? {};

const BUILTINS = new Set([...builtinModules, 'electron']);
// Virtual/shimmed module ids that never resolve from node_modules at runtime.
const VIRTUAL = new Set(['vscode', '@shared']);
// Optional-at-runtime requires guarded by try/catch fallbacks.
const OPTIONAL = new Set(['@homebridge/node-pty-prebuilt-multiarch']);

const IMPORT_RE =
  /^\s*(?:import\s[^'"]*?from\s*|import\s*\(\s*|export\s[^'"]*?from\s*|require\s*\(\s*)['"]([^'"]+)['"]/gm;

function bareToPackage(spec) {
  if (spec.startsWith('@')) {
    const [scope, name] = spec.split('/');
    return name ? `${scope}/${name}` : null;
  }
  return spec.split('/')[0];
}

/**
 * The other direction: a production dependency nothing names.
 *
 * The check above asks whether every IMPORT is a dependency — the direction
 * that crashes a packaged app at boot. Nothing asked the reverse, so a
 * package could sit in `package.json` with no caller, be installed by every
 * user of the npm package, and be collected into the asar. Measured
 * 2026-09-22, four of 51 were: `web-tree-sitter` (4.4 MB), `motion` (1.6 MB),
 * `@google/generative-ai` and `@electron-toolkit/preload`.
 *
 * The corpus is EVERY file, not just `.ts`: the three `@fontsource-variable/*`
 * packages are reached by `@import` from `globals.css`, and a source-only
 * sweep calls them dead. The match is a QUOTED specifier, because the name in
 * prose is not a use — `web-tree-sitter` survived a decade of greps by being
 * discussed in a sentence that says it is not used.
 *
 * Pure and exported for the reason `pruneVanished` and `shouldReclaim` are.
 */
export function unreferencedDeps(names, corpus) {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [...names]
    .filter((name) => !new RegExp(`['"\`]${esc(name)}(?:/[^'"\`]*)?['"\`]`).test(corpus))
    .sort();
}

const offenders = new Map();
function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f);
    // `*.test.ts` is a test; so is a `test-*.ts` HELPER that only tests import.
    // It cannot be named `*.test.ts` — vitest would collect it and fail the run
    // for containing no test — but it is equally absent from the bundle, since
    // electron-vite ships only what main/index.ts transitively imports. Without
    // this the helper's `vitest` import reads as a missing dependency that
    // would crash the packaged app, which it cannot: it is never in the app.
    else if (/\.(ts|mts)$/.test(e.name) && !/\.test\./.test(e.name) && !/^test-/.test(e.name)) {
      const src = fs.readFileSync(f, 'utf8');
      for (const m of src.matchAll(IMPORT_RE)) {
        const spec = m[1];
        if (spec.startsWith('.') || spec.startsWith('node:')) continue;
        const name = bareToPackage(spec);
        if (!name || BUILTINS.has(name) || VIRTUAL.has(name) || OPTIONAL.has(name)) continue;
        if (name.startsWith('@shared')) continue;
        if (!deps[name]) {
          const rel = path.relative(root, f);
          if (!offenders.has(name)) offenders.set(name, new Set());
          offenders.get(name).add(rel);
        }
      }
    }
  }
}
walk(path.join(root, 'src', 'main'));
walk(path.join(root, 'src', 'preload'));

const dupConflicts = Object.keys(deps).filter((k) => devDeps[k] && devDeps[k] !== deps[k]);

/** The gate's own files: both name every package they report. */
const SELF = new Set(['check-main-deps.mjs', 'check-main-deps.test.mjs']);

/**
 * Whether a file can name a dependency in a way that counts as USING it.
 *
 * Pure and exported for the reason `unreferencedDeps` is: a sweep over a tree
 * with nothing wrong in it cannot tell this rule from one that answers `true`
 * to everything, and four mutants proved exactly that.
 *
 * Out: binaries and build artefacts, which cannot import. PROSE (`.md`,
 * `.txt`, `.log`), for the reason `export-reach.test.ts` strips comments — a
 * gate a sentence can satisfy is not a gate, and the first version of this
 * check passed all four dead packages because CLAUDE.md discusses them in
 * backticks, including the line saying `web-tree-sitter` "has never imported
 * it". PYTHON, which cannot import an npm package and which quotes `'motion'`
 * as a CSV filename in the design skill. `package.json`, which names every
 * dependency by definition. And this file and its test.
 *
 * In: everything else, `.css` most of all — the three `@fontsource-variable/*`
 * packages arrive by `@import` from `globals.css`, and a `.ts`-only sweep
 * calls them dead.
 */
export function countsAsUse(fileName) {
  if (SELF.has(fileName)) return false;
  if (fileName === 'package.json' || fileName === 'package-lock.json') return false;
  return !/\.(png|jpg|jpeg|ico|woff2?|db|pyc|tsbuildinfo|md|txt|log|py)$/.test(fileName);
}

/** Every tracked file's text, for the reverse check. */
function corpusOf(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', 'out', 'release', 'dist', '.vite', '.next'].includes(e.name)) {
      continue;
    }
    const f = path.join(dir, e.name);
    if (e.isDirectory()) corpusOf(f, out);
    else if (countsAsUse(e.name)) {
      try {
        out.push(fs.readFileSync(f, 'utf8'));
      } catch {
        /* unreadable is not a reference */
      }
    }
  }
  return out;
}

const unused = unreferencedDeps(Object.keys(deps), corpusOf(root).join('\n'));

let failed = false;
if (offenders.size > 0) {
  failed = true;
  console.error('[main-deps] main/preload imports NOT in dependencies (packaged app would crash at boot):');
  for (const [name, files] of offenders) {
    console.error(`  ${name}  ← ${[...files].slice(0, 4).join(', ')}${files.size > 4 ? ', …' : ''}`);
  }
}
if (dupConflicts.length > 0) {
  failed = true;
  console.error('[main-deps] packages pinned in BOTH dependencies and devDependencies with different ranges (electron-builder may fail to collect them):');
  for (const name of dupConflicts) {
    console.error(`  ${name}: dependencies ${deps[name]} vs devDependencies ${devDeps[name]}`);
  }
}

if (unused.length > 0) {
  failed = true;
  console.error(
    '[main-deps] production dependencies nothing names (installed by every user, packed into the asar):'
  );
  for (const name of unused) console.error(`  ${name}  ${deps[name]}`);
}

if (failed) process.exit(1);
console.log(
  '[main-deps] OK: every main/preload import is a clean production dependency, ' +
    'and every production dependency is named.'
);
