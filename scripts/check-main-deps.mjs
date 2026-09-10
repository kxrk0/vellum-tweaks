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

if (failed) process.exit(1);
console.log('[main-deps] OK: every main/preload import is a clean production dependency.');
