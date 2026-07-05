import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as os from 'node:os';
import { loadEnvManifest } from './loader';

let dir: string | null = null;

async function workspaceWith(yamlBody: string | null): Promise<string> {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-env-'));
  if (yamlBody !== null) {
    await fs.mkdir(path.join(dir, '.vellum'), { recursive: true });
    await fs.writeFile(path.join(dir, '.vellum', 'env.yaml'), yamlBody, 'utf8');
  }
  return dir;
}

afterEach(async () => {
  if (dir) await fs.rm(dir, { recursive: true, force: true });
  dir = null;
});

describe('loadEnvManifest', () => {
  it('missing file yields an empty manifest', async () => {
    const root = await workspaceWith(null);
    expect(await loadEnvManifest(root)).toEqual({ setup: [], allowedHosts: [], env: {} });
  });

  it('parses setup, hosts, and env; coerces scalar env values', async () => {
    const root = await workspaceWith(
      ['setup:', '  - npm install', 'allowedHosts:', '  - registry.npmjs.org', 'env:', '  NODE_ENV: development', '  PORT: 3000'].join('\n'),
    );
    const m = await loadEnvManifest(root);
    expect(m.setup).toEqual(['npm install']);
    expect(m.allowedHosts).toEqual(['registry.npmjs.org']);
    expect(m.env).toEqual({ NODE_ENV: 'development', PORT: '3000' });
  });

  it('malformed yaml and wrong-typed fields fail soft to empty', async () => {
    const root = await workspaceWith('setup: { not: [valid');
    expect(await loadEnvManifest(root)).toEqual({ setup: [], allowedHosts: [], env: {} });

    const root2 = await workspaceWith('setup: 12\nallowedHosts: nope\nenv: [1,2]');
    expect(await loadEnvManifest(root2)).toEqual({ setup: [], allowedHosts: [], env: {} });
  });
});
