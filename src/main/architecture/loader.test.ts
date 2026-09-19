import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/vellum-arch-test' } }));

import { ArchitectureLoader } from './loader';
import type { BrowserWindow } from 'electron';

/**
 * A rules file that does not parse is not a project with no rules.
 *
 * `loadFromDisk` collapsed four different situations into one value: no file,
 * a file whose top-level key is not `rules`, a YAML syntax error, and a real
 * config — the first three all became `EMPTY_CONFIG`, with no log, no error
 * and no way to tell. So a user who mistyped one line of
 * `.vellum/architecture.yaml` had every rule silently switched off while the
 * agent went on writing, and the one channel that could have said so
 * (`architecture.onChanged`) broadcast the empty config to nobody.
 */

let root: string;
let loader: ArchitectureLoader;

const win = { isDestroyed: () => true, webContents: { send: () => {} } } as unknown as BrowserWindow;

function writeConfig(body: string): void {
  mkdirSync(path.join(root, '.vellum'), { recursive: true });
  writeFileSync(path.join(root, '.vellum', 'architecture.yaml'), body, 'utf-8');
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'vlm-arch-'));
  loader = new ArchitectureLoader(win);
});

afterEach(() => {
  loader.dispose();
  rmSync(root, { recursive: true, force: true });
});

describe('the architecture rules file', () => {
  it('loads the rules a valid file declares', async () => {
    writeConfig(
      [
        'rules:',
        '  - id: no-ui-to-main',
        '    kind: forbidden-import',
        '    description: the renderer may not import main',
        '    severity: error',
      ].join('\n')
    );
    loader.setWorkspace(root);
    const loaded = await loader.load();

    expect(loaded.rules).toHaveLength(1);
    expect(loader.lastError()).toBeNull();
  });

  it('says nothing is wrong when there simply is no file', async () => {
    loader.setWorkspace(root);
    const loaded = await loader.load();

    expect(loaded.rules).toEqual([]);
    expect(loader.lastError()).toBeNull();
  });

  it('reports a YAML syntax error instead of silently disabling every rule', async () => {
    writeConfig('rules:\n  - id: broken\n   kind: oops\n  bad indentation: [');
    loader.setWorkspace(root);
    const loaded = await loader.load();

    expect(loaded.rules).toEqual([]);
    expect(loader.lastError()).toBeTruthy();
    expect(loader.lastError()).toMatch(/architecture\.yaml/);
  });

  it('reports a file that parses but declares no rules key', async () => {
    writeConfig('layers:\n  - name: ui\n');
    loader.setWorkspace(root);
    const loaded = await loader.load();

    expect(loaded.rules).toEqual([]);
    expect(loader.lastError()).toMatch(/rules/);
  });

  it('clears the error once the file is fixed', async () => {
    writeConfig('rules: [');
    loader.setWorkspace(root);
    await loader.load();
    expect(loader.lastError()).toBeTruthy();

    writeConfig('rules: []\n');
    await loader.load();
    expect(loader.lastError()).toBeNull();
  });
});
