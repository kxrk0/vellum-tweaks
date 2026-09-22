import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';

/**
 * The CLI never handed the Agent a secret store, and two tools read one.
 *
 * `AgentDeps.secrets` is set by `ipc/chat.ts` and by nothing in `src/cli`, so
 * `ToolContext.secrets` was undefined on every CLI run. Two live tools reach
 * for it, and the surface they use is two methods:
 *
 *   - `replace_in_file` gates its fast-model RE-ANCHOR repair on it
 *     (`file-ops.ts`: `if (ctx.secrets && reanchored < MAX_…)`). A SEARCH that
 *     has gone stale is repaired against the real buffer on the desktop and
 *     simply fails on the CLI. That is not a marginal path: mined from this
 *     machine's archive, `replace_in_file` is 61 calls with 10 errors — 16%,
 *     the highest-volume failure of any tool.
 *   - `web_search` reads `getKey('tavily')`, so it can only ever take the
 *     unauthenticated route there.
 *
 * The store itself was never missing — `~/.vellum/cli/secrets.json` is what
 * `vellum keys` writes and what every provider call already reads. It was one
 * adapter from reaching the tools, which is the shape this loop keeps finding.
 */

const HOME = path.join(os.tmpdir(), `vlm-cli-secrets-${process.pid}`);
const FILE = path.join(HOME, '.vellum', 'cli', 'secrets.json');

vi.mock('node:os', async () => {
  const actual = await vi.importActual<typeof import('node:os')>('node:os');
  return { ...actual, default: { ...actual, homedir: () => HOME }, homedir: () => HOME };
});

const { cliSecretStore } = await import('./secret-store');

function writePool(pool: Record<string, string>): void {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(pool), 'utf8');
}

describe('cliSecretStore', () => {
  beforeEach(() => {
    fs.rmSync(HOME, { recursive: true, force: true });
    delete process.env['ANTHROPIC_API_KEY'];
    delete process.env['TAVILY_API_KEY'];
  });
  afterEach(() => {
    fs.rmSync(HOME, { recursive: true, force: true });
    delete process.env['ANTHROPIC_API_KEY'];
    delete process.env['TAVILY_API_KEY'];
  });

  it('reads a provider key out of the file the CLI already writes', async () => {
    writePool({ anthropic: 'sk-ant-from-file' });
    expect(await cliSecretStore().getApiKey('anthropic')).toBe('sk-ant-from-file');
  });

  it('and the environment still wins, which is the order the store documents', async () => {
    writePool({ anthropic: 'sk-ant-from-file' });
    process.env['ANTHROPIC_API_KEY'] = 'sk-ant-from-env';
    expect(await cliSecretStore().getApiKey('anthropic')).toBe('sk-ant-from-env');
  });

  it('answers null for a key that is not set, never the empty string', async () => {
    // `resolveFastModel` branches on truthiness either way, but the interface
    // it is handed says `string | null` — and "" is a key of length zero,
    // which is the not-measured/measured-as-nothing collapse again.
    expect(await cliSecretStore().getApiKey('anthropic')).toBeNull();
  });

  it('reads a NAMED secret by its raw name — `vellum keys set tavily` already writes one', async () => {
    // That command casts its argument to ProviderId with no validation, so
    // the entry lands in the pool today and nothing could read it back.
    writePool({ tavily: 'tvly-abc' });
    expect(await cliSecretStore().getKey('tavily')).toBe('tvly-abc');
  });

  it('and its environment variable, derived the same way a provider is', async () => {
    process.env['TAVILY_API_KEY'] = 'tvly-env';
    expect(await cliSecretStore().getKey('tavily')).toBe('tvly-env');
  });

  it('null for a named secret nobody set', async () => {
    expect(await cliSecretStore().getKey('tavily')).toBeNull();
  });
});

describe('both CLI paths hand it to the Agent', () => {
  const read = (rel: string) =>
    stripComments(fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8'));

  it('the REPL does', () => {
    expect(read('bridge/agent-bridge.ts')).toMatch(/[\s{]secrets: cliSecretStore\(\)/);
  });

  it('and `vellum task`, which is the path `npm run eval` drives', () => {
    expect(read('sub-commands/task.ts')).toMatch(/[\s{]secrets: cliSecretStore\(\)/);
  });
});
