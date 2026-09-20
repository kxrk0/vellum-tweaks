import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import yaml from 'js-yaml';
import { APP_TITLE } from './brand';

/**
 * What the installer calls the product, held against what the product calls
 * itself.
 *
 * `brand.ts` exists because the domain was a literal in three files and all
 * three were wrong at once. The installer is the fourth place, and it had
 * drifted the same way — not the name, the CLAIM. `package.json` says
 * "Agentic AI coding companion"; CLAUDE.md opens with the same words; the
 * user's own call is on record twice, that the identity is chat-first and
 * that the editor window was cancelled for being an IDE surface. The Linux
 * desktop entry shipped `Comment: AI engineering IDE` and
 * `Categories: Development;IDE`, which is the tooltip in every app menu and
 * the section of every launcher it files itself under.
 *
 * Nobody would find that from inside the app: it appears in exactly one YAML
 * file, reaches only Linux users, and contradicts a decision recorded
 * elsewhere.
 *
 * The other half is a line that matches nothing. `asarUnpack` lists
 * a globstar under `resources`, but `files` only puts `out` and its subtree and `package.json` into
 * the asar, so nothing under `resources/` is ever inside it to unpack.
 * Checked against the installed build on this machine:
 * `resources/app.asar.unpacked/` holds `node_modules` and nothing else. The
 * skills sit beside the asar because `extraResources` puts them there, which
 * is a different mechanism — so the line reads as "the resources are
 * unpacked" to the next person and does nothing.
 */

const cfg = yaml.load(
  readFileSync(join(process.cwd(), 'electron-builder.yml'), 'utf-8')
) as {
  productName?: string;
  files?: string[];
  asarUnpack?: string[];
  nsis?: { shortcutName?: string };
  linux?: { desktop?: { entry?: Record<string, string> } };
};

const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf-8')) as {
  description?: string;
};

describe('the words the installer ships', () => {
  const entry = cfg.linux?.desktop?.entry ?? {};

  it('uses the product name everywhere it names the product', () => {
    expect(cfg.productName).toBe(APP_TITLE);
    expect(cfg.nsis?.shortcutName).toBe(APP_TITLE);
    expect(entry['Name']).toBe(APP_TITLE);
  });

  it('does not call it an IDE', () => {
    // The identity is chat-first and the editor window was cancelled for
    // being an IDE surface. A tooltip that says otherwise is the product
    // disagreeing with itself in the one place a Linux user reads first.
    expect(entry['Comment'] ?? '').not.toMatch(/\bIDE\b/);
    expect(entry['Categories'] ?? '').not.toMatch(/\bIDE\b/);
  });

  it('describes it the way package.json does', () => {
    const first = (pkg.description ?? '').split(/[—,.]/)[0]!.trim().toLowerCase();
    expect(first.length).toBeGreaterThan(8);
    expect((entry['Comment'] ?? '').toLowerCase()).toContain(first);
  });

  it('unpacks only things that are in the asar to begin with', () => {
    // `files` decides what goes in; an `asarUnpack` pattern rooted anywhere
    // else can never match, and reads as a rule that is doing something.
    const roots = (cfg.files ?? [])
      .filter((f) => !f.startsWith('!'))
      .map((f) => f.replace(/^\.\//, '').split('/')[0]!);
    for (const pattern of cfg.asarUnpack ?? []) {
      const root = pattern.replace(/^\.\//, '').split('/')[0]!;
      const reachable = root.includes('*') || roots.includes(root);
      expect(reachable, `asarUnpack "${pattern}" matches nothing files puts in the asar`).toBe(
        true
      );
    }
  });
});
