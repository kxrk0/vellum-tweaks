import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { installCliEgress, type EgressPrivacy } from './egress';
import { loadMain } from './main-modules';
import { stripComments } from '@shared/strip-comments';

/**
 * `localOnly` is a privacy promise with a toggle and an org-policy lock, and
 * in a terminal it stopped nothing. Both CLI paths build a PrivacyManager,
 * apply the org policy to it and redact every outbound prompt with it — and
 * `installEgressGate`, the only thing that ASKS `shouldBlock`, was named
 * nowhere in `src/cli`. `vellum serve` is the network-reachable one.
 *
 * The manifest half rides along because half a gate is worse than none: a
 * repository's `.vellum/env.yaml` allowlist is scaffolded by `vellum init`
 * with a comment explaining the key, and nothing there read it. Installing the
 * gate alone would take a working setup and break it.
 */

const read = (rel: string): string =>
  stripComments(fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8'));

/** A manager that remembers what the manifest told it. */
function recorder(): EgressPrivacy & { hosts: string[][]; blocked: string[] } {
  const state = {
    hosts: [] as string[][],
    blocked: [] as string[],
    shouldBlock(h: string): boolean {
      state.blocked.push(h);
      return false;
    },
    setManifestHosts(hosts: string[]): void {
      state.hosts.push(hosts);
    },
  };
  return state;
}

describe('the CLI installs the gate that reads local-only', () => {
  let installs: number;
  let fakeLoad: typeof loadMain;

  beforeEach(() => {
    installs = 0;
    fakeLoad = ((rel: string) => {
      if (rel === 'privacy/egress-gate.ts') {
        return Promise.resolve({ installEgressGate: () => { installs += 1; } });
      }
      return loadMain(rel as Parameters<typeof loadMain>[0]);
    }) as typeof loadMain;
  });

  it('installs it', async () => {
    await installCliEgress(recorder(), null, fakeLoad);
    expect(installs).toBe(1);
  });

  it('survives a module that will not load, because an inert gate is the state it fixes', async () => {
    const broken = ((rel: string) =>
      rel === 'privacy/egress-gate.ts'
        ? Promise.reject(new Error('nope'))
        : loadMain(rel as Parameters<typeof loadMain>[0])) as typeof loadMain;
    const privacy = recorder();
    await expect(installCliEgress(privacy, null, broken)).resolves.toBeUndefined();
    // The manifest half still ran.
    expect(privacy.hosts).toEqual([[]]);
  });
});

describe("the workspace's own allowlist", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-egress-'));
    fs.mkdirSync(path.join(dir, '.vellum'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, '.vellum', 'env.yaml'),
      'allowedHosts:\n  - registry.npmjs.org\n  - localhost:5173\n',
      'utf8'
    );
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('reaches the manager at startup', async () => {
    const privacy = recorder();
    await installCliEgress(privacy, dir);
    expect(privacy.hosts.at(-1)).toEqual(['registry.npmjs.org', 'localhost:5173']);
  });

  it('clears the list when there is no workspace at all', async () => {
    const privacy = recorder();
    await installCliEgress(privacy, null);
    expect(privacy.hosts.at(-1)).toEqual([]);
  });
});

/**
 * Both send paths, and the switch. A helper nobody calls is the shape this
 * whole file is about.
 */
describe('both CLI paths reach for it', () => {
  it('the runner bridge installs it', () => {
    expect(read('bridge/agent-bridge.ts')).toMatch(/installCliEgress\(/);
  });

  it('vellum task installs it', () => {
    expect(read('sub-commands/task.ts')).toMatch(/installCliEgress\(/);
  });

  it('the module is in the static map, or the published bundle cannot find it', () => {
    const map = read('bridge/main-modules.ts');
    expect(map).toContain("'privacy/egress-gate.ts'");
    expect(map).toContain("'env-manifest/loader.ts'");
  });
});
