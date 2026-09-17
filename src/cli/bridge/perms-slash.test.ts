import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { findSlash, type SlashContext } from './cli-slash-commands';
import { PermissionRulesStore } from '../../main/permissions/rules-store';

// rules-store imports electron for the GLOBAL tier only; the workspace tier
// this test drives never touches it.
vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() } }));

/**
 * `/perms` used to write `.vellum/permissions.yaml` in a shape of its own.
 * Neither that filename nor that shape appeared anywhere else in the codebase,
 * so `deny` printed "denied" and the tool stayed allowed — in the CLI and in
 * the app, for good.
 *
 * The test that would have caught it is not "does it write a file" but "can
 * the store that enforces rules read what it wrote", so that is what this
 * asserts: across the CLI/main boundary, through the real
 * `PermissionRulesStore`.
 */
describe('/perms writes rules the app can actually enforce', () => {
  let ws: string;
  let lines: string[];

  beforeEach(() => {
    ws = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-perms-'));
    lines = [];
  });
  afterEach(() => fs.rmSync(ws, { recursive: true, force: true }));

  function ctx(): SlashContext {
    return {
      bridge: undefined,
      workspace: ws,
      exit: () => undefined,
      clear: () => undefined,
      notice: (l: string[] | string) => { lines.push(...(Array.isArray(l) ? l : [l])); },
      heading: () => undefined,
    } as unknown as SlashContext;
  }

  function perms(args: string): void {
    const cmd = findSlash('perms');
    expect(cmd, '/perms is registered').toBeDefined();
    cmd!.run(args, ctx());
  }

  it('a denied tool comes back as a deny from PermissionRulesStore', async () => {
    perms('deny curl');

    const store = new PermissionRulesStore();
    await store.loadWorkspace(ws);
    expect(store.resolve('curl', null).effect).toBe('deny');
  });

  it('an allowed tool comes back as an allow', async () => {
    perms('allow read_file');

    const store = new PermissionRulesStore();
    await store.loadWorkspace(ws);
    expect(store.resolve('read_file', null).effect).toBe('allow');
  });

  it('writes the file the store reads, not a name of its own', () => {
    perms('deny curl');
    expect(fs.existsSync(path.join(ws, '.vellum', 'permissions.json'))).toBe(true);
    expect(fs.existsSync(path.join(ws, '.vellum', 'permissions.yaml'))).toBe(false);
  });

  it('correcting a rule replaces it instead of stacking a second one', async () => {
    perms('deny curl');
    perms('allow curl');

    const parsed = JSON.parse(
      fs.readFileSync(path.join(ws, '.vellum', 'permissions.json'), 'utf8')
    ) as { rules: Array<{ pattern: string }> };
    expect(parsed.rules.filter((r) => r.pattern === 'curl')).toHaveLength(1);

    const store = new PermissionRulesStore();
    await store.loadWorkspace(ws);
    expect(store.resolve('curl', null).effect).toBe('allow');
  });

  it('says where the rule takes effect, because the CLI does not enforce it', () => {
    perms('deny curl');
    expect(lines.join(' ')).toMatch(/CLI does not enforce/i);
  });

  it('lists what is there, and says so when nothing is', () => {
    perms('');
    expect(lines.join(' ')).toMatch(/no rules/i);

    lines = [];
    perms('deny curl');
    lines = [];
    perms('');
    expect(lines.join(' ')).toMatch(/deny\s+curl/);
  });
});
