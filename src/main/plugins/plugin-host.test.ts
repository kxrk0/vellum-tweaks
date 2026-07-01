import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import * as os from 'node:os';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

const tmpRoot = path.join(os.tmpdir(), `vellum-plugin-host-${Date.now()}`);
const userDataDir = path.join(tmpRoot, 'user-data');
const pluginsDir = path.join(userDataDir, 'plugins');

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => {
      if (name === 'userData') return userDataDir;
      throw new Error(`unexpected getPath(${name}) in plugin-host test`);
    },
    isPackaged: false,
  },
}));

// Import AFTER the mock is registered.
import { PluginHost, isValidPluginId } from './plugin-host';

async function writePlugin(id: string, body: {
  manifest: Record<string, unknown>;
  commandsJson?: unknown;
}): Promise<void> {
  const dir = path.join(pluginsDir, id);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'vellum-plugin.json'), JSON.stringify(body.manifest), 'utf8');
  if (body.commandsJson !== undefined) {
    await fs.writeFile(path.join(dir, 'commands.json'), JSON.stringify(body.commandsJson), 'utf8');
  }
}

describe('PluginHost.commandContributions', () => {
  beforeAll(async () => {
    await fs.mkdir(pluginsDir, { recursive: true });
  });

  afterAll(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  beforeEach(async () => {
    // Clean slate per test.
    await fs.rm(pluginsDir, { recursive: true, force: true });
    await fs.mkdir(pluginsDir, { recursive: true });
  });

  it('returns an empty array when no plugins contribute commands', async () => {
    await writePlugin('skills-only', {
      manifest: { id: 'skills-only', name: 'X', version: '1.0.0', description: 'x', api: '1', contributes: { skills: true } },
    });
    const host = new PluginHost();
    await host.load();
    const out = await host.commandContributions();
    expect(out).toEqual([]);
  });

  it('flattens declarative commands from one plugin', async () => {
    await writePlugin('one', {
      manifest: {
        id: 'one', name: 'One', version: '1.0.0', description: 'p', api: '1',
        contributes: { commands: 'commands.json' },
      },
      commandsJson: [
        { id: 'foo', description: 'do foo', body: 'foo body $ARGS' },
        { id: 'bar', description: 'do bar', body: 'bar body' },
      ],
    });
    const host = new PluginHost();
    await host.load();
    const out = await host.commandContributions();
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ id: 'foo', pluginId: 'one', body: 'foo body $ARGS' });
    expect(out[1]).toMatchObject({ id: 'bar', pluginId: 'one' });
  });

  it('aggregates across multiple plugins, dropping malformed entries', async () => {
    await writePlugin('alpha', {
      manifest: {
        id: 'alpha', name: 'A', version: '1.0.0', description: 'a', api: '1',
        contributes: { commands: 'commands.json' },
      },
      commandsJson: [
        { id: 'good', description: 'ok', body: 'ok' },
        { id: 'BAD_ID', description: 'caps not allowed', body: 'x' },
        { id: 'no-body', description: 'missing body' },
      ],
    });
    await writePlugin('beta', {
      manifest: {
        id: 'beta', name: 'B', version: '1.0.0', description: 'b', api: '1',
        contributes: { commands: 'commands.json' },
      },
      commandsJson: [{ id: 'also-good', description: 'ok', body: 'ok' }],
    });
    const host = new PluginHost();
    await host.load();
    const out = await host.commandContributions();
    const ids = out.map((c) => c.id).sort();
    expect(ids).toEqual(['also-good', 'good']);
  });

  it('skips contributions from disabled plugins', async () => {
    await writePlugin('disabled-one', {
      manifest: {
        id: 'disabled-one', name: 'D', version: '1.0.0', description: 'd', api: '1',
        contributes: { commands: 'commands.json' },
      },
      commandsJson: [{ id: 'hidden', description: 'hidden', body: 'x' }],
    });
    const host = new PluginHost();
    await host.load();
    await host.setEnabled('disabled-one', false);
    const out = await host.commandContributions();
    expect(out).toEqual([]);
  });

  it('toolContributions surfaces rootDir alongside each tool def', async () => {
    await writePlugin('toolish', {
      manifest: {
        id: 'toolish', name: 'T', version: '1.0.0', description: 't', api: '1',
        contributes: { tools: 'tools.json' },
      },
    });
    // Write a tools.json manually since the writePlugin helper only supports commandsJson.
    await fs.writeFile(
      path.join(pluginsDir, 'toolish', 'tools.json'),
      JSON.stringify([
        {
          id: 'demo_echo',
          description: 'echo',
          command: 'echo {{x}}',
        },
      ]),
      'utf8'
    );
    const host = new PluginHost();
    await host.load();
    const out = await host.toolContributions();
    expect(out).toHaveLength(1);
    expect(out[0]?.pluginId).toBe('toolish');
    expect(out[0]?.rootDir).toBe(path.join(pluginsDir, 'toolish'));
    expect(out[0]?.command).toBe('echo {{x}}');
  });

  it('toolContributions surfaces script-backed tools and drops both-set defs', async () => {
    await writePlugin('mixed', {
      manifest: {
        id: 'mixed', name: 'M', version: '1.0.0', description: 'm', api: '1',
        contributes: { tools: 'tools.json' },
      },
    });
    await fs.writeFile(
      path.join(pluginsDir, 'mixed', 'tools.json'),
      JSON.stringify([
        // valid command-only
        { id: 'cmd_one', description: 'c', command: 'echo 1' },
        // valid script-only
        { id: 'script_one', description: 's', script: 'main.mjs' },
        // invalid: both set — must be dropped
        { id: 'both', description: 'b', command: 'echo', script: 'main.mjs' },
        // invalid: neither set — must be dropped
        { id: 'neither', description: 'n' },
      ]),
      'utf8'
    );
    const host = new PluginHost();
    await host.load();
    const out = await host.toolContributions();
    const ids = out.map((c) => c.id).sort();
    expect(ids).toEqual(['cmd_one', 'script_one']);
  });

  it('returns empty array when commands.json is invalid JSON (logs, never throws)', async () => {
    const dir = path.join(pluginsDir, 'broken');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, 'vellum-plugin.json'),
      JSON.stringify({ id: 'broken', name: 'B', version: '1.0.0', description: 'b', api: '1', contributes: { commands: 'commands.json' } }),
      'utf8'
    );
    await fs.writeFile(path.join(dir, 'commands.json'), '{not json', 'utf8');
    const host = new PluginHost();
    await host.load();
    const out = await host.commandContributions();
    expect(out).toEqual([]);
  });
});

describe('isValidPluginId — install-dir path-traversal gate', () => {
  it('accepts real plugin ids', () => {
    for (const id of ['vellum-example', 'my-plugin', 'a1', 'abc-123-xyz']) {
      expect(isValidPluginId(id)).toBe(true);
    }
  });

  it('rejects traversal, separators, dots, caps, and length violations', () => {
    for (const id of [
      '../../evil',
      '..\\evil',
      'a/b',
      'a\\b',
      'has.dot',
      '..',
      'UPPER',
      'with space',
      'a', // too short (2-64)
      '',
      'x'.repeat(65) // too long
    ]) {
      expect(isValidPluginId(id)).toBe(false);
    }
  });

  it('rejects non-string ids (a runtime-undefined id must not coerce to valid)', () => {
    expect(isValidPluginId(undefined)).toBe(false);
    expect(isValidPluginId(null)).toBe(false);
    expect(isValidPluginId(42)).toBe(false);
  });
});

describe('PluginHost.installFromDir — refuses a path-unsafe manifest id', () => {
  it('throws before touching the filesystem for a traversing id', async () => {
    const host = new PluginHost();
    await expect(
      host.installFromDir('/tmp/whatever-src', {
        id: '../../../../evil',
        name: 'Evil',
        version: '1.0.0',
        description: '',
        api: '1'
      })
    ).rejects.toThrow(/path-unsafe/i);
  });
});
