import { describe, it, expect } from 'vitest';
import { serveBanner } from './serve-banner';
import type { ApiServerStatus } from '@shared/types';

/**
 * What a user has after `vellum serve` prints and returns the terminal.
 *
 * Every route but `GET /v1/status` requires a bearer token — the server
 * mints two per session, a full one for POST and a read-only one for GET —
 * and the command printed three lines: the URL, the workspace, and how to
 * quit. Reproduced live on port 3877: `/v1/status` 200, `/v1/tools` and
 * `/v1/workspace` both `401 unauthorized — missing or invalid bearer
 * token`, and the same call with the token read out of
 * `~/.vellum/cli/api-server-token` answering 200 with the tool list. The
 * value was sitting in a local variable in `runServe` the whole time: it is
 * what `server.start()` returns.
 *
 * The desktop has no such gap — `/serve` fills the composer with the token
 * and a working curl line — so this was one host disagreeing with the
 * other, not a policy about not printing secrets.
 *
 * The example carries the token INLINE rather than substituting it out of
 * the file, because `$(cat …)` is bash and this CLI runs on PowerShell as
 * often as not; a line that works on one of the two shells this app ships
 * with is a wrong fact half the time.
 */

const status = (over: Partial<ApiServerStatus> = {}): ApiServerStatus => ({
  running: true,
  port: 3839,
  startedAt: Date.now(),
  token: 'f'.repeat(64),
  readToken: 'a'.repeat(64),
  tokenPath: 'C:\\Users\\x\\.vellum\\cli\\api-server-token',
  ...over,
});

describe('the banner vellum serve prints', () => {
  it('says where the server is and what it is bound to', () => {
    const out = serveBanner(status(), 'C:\\work\\repo');
    expect(out).toContain('http://127.0.0.1:3839');
    expect(out).toContain('C:\\work\\repo');
    expect(out).toContain('Ctrl+C');
  });

  it('says a token is needed, and which route is the exception', () => {
    const out = serveBanner(status(), '/w');
    expect(out).toMatch(/bearer token/i);
    expect(out).toContain('/v1/status');
  });

  it('carries the token a caller needs, in a line that can be run as printed', () => {
    const out = serveBanner(status(), '/w');
    const example = out.split('\n').find((l) => l.includes('curl'));
    expect(example, 'no runnable example in the banner').toBeDefined();
    expect(example).toContain(`Bearer ${'f'.repeat(64)}`);
    expect(example).toContain('http://127.0.0.1:3839/');
    // No shell substitution: the same characters work in bash and PowerShell.
    expect(example).not.toMatch(/\$\(|`|%[A-Z_]+%/);
  });

  it('names the read-only token as well, since nothing else ever mentions it', () => {
    const out = serveBanner(status(), '/w');
    expect(out).toContain('a'.repeat(64));
    expect(out).toMatch(/read-only|GET only/i);
  });

  it('says where the tokens persist, so a second terminal can find them', () => {
    const out = serveBanner(status(), '/w');
    expect(out).toContain('C:\\Users\\x\\.vellum\\cli\\api-server-token');
  });

  /**
   * A server that started always has a token. If one is ever missing, the
   * banner says so rather than printing `Bearer null` as if it were usable.
   */
  it('does not offer a call it cannot make', () => {
    const out = serveBanner(status({ token: null, readToken: null }), '/w');
    expect(out).not.toContain('Bearer null');
    expect(out).not.toMatch(/curl/);
    expect(out).toMatch(/could not|no token/i);
  });
});

describe('what the banner says about the agent', () => {
  /**
   * Whether this server can be GIVEN work is the first thing a remote
   * runner's operator needs, and it is the half that answered 503
   * unconditionally before there was an agent behind it.
   */
  const running = {
    ok: true as const,
    dispatch: async () => {},
    chatId: '0123456789abcdef',
    label: 'anthropic/claude-x (agent mode)',
    shutdown: () => {},
  };

  it('names the model a task will run on, and the chat to peek at', () => {
    const out = serveBanner(status(), '/w', running);
    expect(out).toContain('anthropic/claude-x');
    expect(out).toContain('/v1/chat/send');
    expect(out).toContain('01234567');
  });

  it('says why there is no agent, and that the read routes still work', () => {
    const out = serveBanner(status(), '/w', { ok: false, reason: 'no provider resolved' });
    expect(out).toContain('no provider resolved');
    expect(out).toMatch(/503/);
    expect(out).toMatch(/read routes/i);
  });

  it('says nothing about an agent when it was not asked to', () => {
    expect(serveBanner(status(), '/w')).not.toMatch(/agent:/);
  });
});
