import { describe, expect, it } from 'vitest';
import { Redactor } from './redactor';

const r = new Redactor();

function redact(text: string, opts: Parameters<Redactor['redact']>[1] = { enableSecrets: true }) {
  return r.redact(text, opts);
}

describe('Redactor — secret patterns', () => {
  it('redacts classic OpenAI sk- keys', () => {
    const out = redact('Use sk-abc123def456ghi789jkl012mno345pq67rsT for the request.');
    expect(out.text).toContain('[REDACTED:api-key]');
    expect(out.text).not.toContain('sk-abc123');
    expect(out.matches[0]?.kind).toBe('api-key');
  });

  it('redacts Anthropic sk-ant- keys', () => {
    // sk-ant- regex requires [a-zA-Z0-9-]{20,} — no underscores allowed.
    const out = redact('export ANTHROPIC_API_KEY=sk-ant-api03-abcdefghijklmnopqrstuvwxyz');
    expect(out.text).toContain('[REDACTED:api-key]');
  });

  it('redacts new OpenAI sk-proj- project keys', () => {
    const out = redact('OPENAI_API_KEY=sk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_abc');
    expect(out.text).toContain('[REDACTED:api-key]');
  });

  it('redacts AWS access keys', () => {
    const out = redact('Access AKIAIOSFODNN7EXAMPLE secret');
    expect(out.text).toContain('[REDACTED:aws-key]');
    expect(out.text).not.toContain('AKIAIOSFODNN7EXAMPLE');
  });

  it('redacts the full GitHub token family', () => {
    const inputs = [
      'ghp_abc123def456ghi789jkl012mno345pqr',
      'gho_oauth_token_with_more_than_twenty_chars',
      'ghu_user_to_server_token_for_apps_xxxx',
      'ghs_server_to_server_token_apps_xxxxxx',
      'ghr_refresh_token_for_apps_lots_of_chars',
      'github_pat_11ABCDEFG0123456789_abcdefghijklmn',
      'glpat-aBcDefGhIjKlMnOpQr0123',
    ];
    for (const tok of inputs) {
      const out = redact(`Token: ${tok}`);
      expect(out.text, `failed for ${tok}`).toContain('[REDACTED:token]');
      expect(out.text, `failed for ${tok}`).not.toContain(tok);
    }
  });

  it('redacts Slack tokens (bot/user/admin/legacy)', () => {
    const inputs = [
      'xoxb-1234567890-12345-AbCdEfGhIjKlMnOpQrStUvWx',
      'xoxp-1234567890-1234567890-1234567890-abcdef',
      'xoxa-2-aBcDefGhIjKlMnOpQr0123',
      'xoxr-1234567890-abcdef',
      'xoxs-1234567890-abcdef',
    ];
    for (const tok of inputs) {
      const out = redact(tok);
      expect(out.text, `failed for ${tok}`).toContain('[REDACTED:token]');
    }
  });

  it('redacts Google API keys', () => {
    // Exactly 35 chars after `AIza`, terminated by end-of-string (\b boundary).
    const out = redact('Maps key: AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz_-01234');
    expect(out.text).toContain('[REDACTED:api-key]');
  });

  it('redacts npm tokens', () => {
    // 36 chars after `npm_`.
    const out = redact('Publish with npm_ABCDEFghijklMNOPQRstuvwxYZ0123456789');
    expect(out.text).toContain('[REDACTED:token]');
  });

  it('redacts Stripe keys (sk/pk/rk × test/live)', () => {
    const inputs = [
      'sk_live_4eC39HqLyjWDarjtT1zdp7dc',
      'sk_test_4eC39HqLyjWDarjtT1zdp7dc',
      'pk_live_TYooMQauvdEDq54NiTphI7jx',
      'pk_test_TYooMQauvdEDq54NiTphI7jx',
      'rk_live_AbcDefGhiJklMnoPqrStuVwxYz',
    ];
    for (const k of inputs) {
      const out = redact(k);
      expect(out.text, `failed for ${k}`).toContain('[REDACTED:api-key]');
    }
  });

  it('redacts PEM private keys spanning multiple lines', () => {
    const pem = [
      '-----BEGIN RSA PRIVATE KEY-----',
      'MIIEpAIBAAKCAQEA0Z3VS5JJcds3xfn/ygWyF...',
      '-----END RSA PRIVATE KEY-----',
    ].join('\n');
    const out = redact(`Here is the key:\n${pem}\nDone.`);
    expect(out.text).toContain('[REDACTED:private-key]');
    expect(out.text).not.toContain('MIIEpAIBAAKCAQEA');
  });

  it('does NOT touch ordinary text that looks vaguely like a token', () => {
    // `sk-` followed by < 32 chars is too short for the classic OpenAI pattern.
    const out = redact('Talk to me about sk-only-21-chars-here for a minute.');
    expect(out.text).toBe('Talk to me about sk-only-21-chars-here for a minute.');
    expect(out.matches).toEqual([]);
  });

  it('redacts a generic SHOUTY_VAR=bareValue via the env catch-all', () => {
    const out = redact('Run with DB_HOST=prod.internal then go');
    expect(out.text).toContain('DB_HOST=[REDACTED]');
    expect(out.text).not.toContain('prod.internal');
  });

  it('redacts QUOTED env values — double, single, and backtick (was leaking)', () => {
    const cases: [string, string][] = [
      ['DB_PASSWORD="hunter2secret"', 'hunter2secret'],
      ["API_SECRET='s3cr3t-value'", 's3cr3t-value'],
      ['AUTH_TOKEN=`tok-en-value`', 'tok-en-value'],
    ];
    for (const [input, secret] of cases) {
      const out = redact(input);
      expect(out.text, `failed for ${input}`).toContain('=[REDACTED]');
      expect(out.text, `failed for ${input}`).not.toContain(secret);
    }
  });

  it('leaves code alone that merely assigns to a capital letter', () => {
    // The shape that broke a real run (2026-09-13): the model read its own
    // redacted command back and re-sent it, and node refused the source.
    const src = "node -e \"const D=require('better-sqlite3'); const db=new D('x.db');\"";
    expect(redact(src).text).toBe(src);
    for (const ok of ['const X=1', 'let ID=getId()', 'URL=window.location', 'DB=open()']) {
      expect(redact(ok).text, `redacted ${ok}`).toBe(ok);
    }
  });

  it('still catches a credential name with no underscore in it', () => {
    for (const [input, secret] of [
      ['TOKEN=abc123xyz', 'abc123xyz'],
      ['PASSWORD=hunter2', 'hunter2'],
      ['APIKEY=zzz999', 'zzz999'],
      ['CREDENTIALS=blob', 'blob'],
    ] as const) {
      const out = redact(input).text;
      expect(out, `missed ${input}`).toContain('=[REDACTED]');
      expect(out).not.toContain(secret);
    }
  });

  it('keeps the var name and drops only the value for a quoted secret', () => {
    const out = redact('DB_PASSWORD="hunter2"');
    expect(out.text).toBe('DB_PASSWORD=[REDACTED]');
  });

  it('does not double-redact an env value a specific pass already handled', () => {
    // The token pass redacts ghp_… first; the env pass must leave the label be.
    const out = redact('GITHUB_TOKEN=ghp_abcdefghij0123456789ABCDEF');
    // The specific token label must survive — env must not overwrite it with a
    // plain [REDACTED] (that would drop the `:token` kind).
    expect(out.text).toContain('[REDACTED:token]');
    expect(out.text).not.toContain('ghp_abcdefghij');
  });

  it('records start/end offsets that align with the original text', () => {
    const txt = 'Header AKIAIOSFODNN7EXAMPLE trailer';
    const out = redact(txt);
    const match = out.matches.find((m) => m.kind === 'aws');
    expect(match).toBeDefined();
    expect(txt.slice(match!.start, match!.end)).toBe('AKIAIOSFODNN7EXAMPLE');
  });
});

describe('Redactor — PII pass (opt-in)', () => {
  it('does NOT redact emails when enablePii is false', () => {
    const out = redact('Contact me at test@example.com');
    expect(out.text).toContain('test@example.com');
  });

  it('redacts emails when enablePii is true', () => {
    const out = redact('Contact me at test@example.com', { enablePii: true });
    expect(out.text).toContain('[REDACTED:email]');
  });
});

describe('Redactor — path scrubbing (opt-in)', () => {
  it('replaces workspace root with <workspace> when enabled', () => {
    const out = redact('Edit /Users/me/proj/src/index.ts please', {
      enablePaths: true,
      workspaceRoot: '/Users/me/proj',
    });
    expect(out.text).toContain('<workspace>/src/index.ts');
  });

  it('leaves the workspace path alone when the option is off', () => {
    const out = redact('Edit /Users/me/proj/src/index.ts please', {
      enableSecrets: false,
    });
    expect(out.text).toContain('/Users/me/proj/src/index.ts');
  });
});

describe('Redactor — recursive redactInputObject', () => {
  it('walks nested arrays and objects, collecting matches', () => {
    const input = {
      command: 'curl -H "Authorization: Bearer ghp_abcdefghij0123456789ABC"',
      env: ['PATH=/usr/bin', 'GITHUB_TOKEN=ghp_AnotherTokenLongEnoughZZZ'],
      nested: { key: 'AKIAIOSFODNN7EXAMPLE' },
    };
    const { value, matches } = r.redactInputObject(input, { enableSecrets: true });
    expect(JSON.stringify(value)).toContain('[REDACTED:token]');
    expect(JSON.stringify(value)).toContain('[REDACTED:aws-key]');
    expect(matches.length).toBeGreaterThan(0);
  });
});

/**
 * The providers this app actually ships, held to the same bar.
 *
 * `sk-[a-zA-Z0-9]{32,}` allowed no hyphen after the prefix, so
 * `sk-or-v1-<hex>` — OpenRouter — failed two characters in and matched neither
 * `sk-ant-` nor `sk-proj-`. Measured across 500 requests, this machine is 100%
 * Ollama Cloud and OpenRouter: the credential most likely to reach a provider
 * inside a transcript was the only one in the family not redacted.
 */
describe('Redactor — every provider in the registry', () => {
  const key = (s: string): string => `Here is the key ${s} for the call.`;

  it('redacts an OpenRouter key', () => {
    const out = redact(key(`sk-or-v1-${'0123456789abcdef'.repeat(4)}`));
    expect(out.text).toContain('[REDACTED:api-key]');
    expect(out.text).not.toContain('sk-or-v1');
  });

  it('redacts a Groq key', () => {
    const out = redact(key(`gsk_${'A'.repeat(52)}`));
    expect(out.text).toContain('[REDACTED:api-key]');
    expect(out.text).not.toContain('gsk_A');
  });

  it('still redacts the three it always did', () => {
    for (const k of [
      `sk-${'a'.repeat(48)}`,
      `sk-proj-${'AbCd_-'.repeat(6)}`,
      `sk-ant-api03-${'x'.repeat(40)}`,
    ]) {
      const out = redact(key(k));
      expect(out.text, k).toContain('[REDACTED:api-key]');
      expect(out.text, k).not.toContain(k);
    }
  });

  it('leaves ordinary hyphenated prose alone', () => {
    // `\b` is what makes the wider pattern safe: the `sk` inside these words
    // has a letter in front of it, so there is no word boundary to start on.
    const prose =
      'A task-oriented-and-quite-long-identifier next to risk-assessment-framework-v2-final.';
    const out = redact(prose);
    expect(out.text).toBe(prose);
  });

  it('does not invent a key out of a short sk- word', () => {
    const text = 'sk-short and sk-also-short are not credentials.';
    expect(redact(text).text).toBe(text);
  });

  it('says nothing about an Ollama Cloud key, which has no prefix to match', () => {
    // Recorded rather than pretended: an opaque hex token cannot be told from
    // a commit hash by shape, and a pattern that caught it would redact every
    // sha in every transcript.
    const opaque = 'a1b2c3d4e5f6'.repeat(4);
    expect(redact(`token ${opaque}`).text).toContain(opaque);
  });
});

/**
 * A build knob is not a credential, and the model reads its own commands back.
 *
 * The env catch-all matches on the NAME — `[A-Z][A-Z0-9]*(_[A-Z0-9]+)+`, an
 * underscore-separated SHOUTY word — and that is a weak signal. Found in this
 * machine's archive on 2026-09-21: the model ran
 *
 *     SDL_VIDEODRIVER=dummy python -c …
 *
 * and read its own command back as `SDL_VIDEODRIVER=[REDACTED]`. The redactor
 * runs on the OUTBOUND prompt, so the value is gone from the history the model
 * reasons over: it cannot vary the flag, cannot reproduce the run, and cannot
 * see what it set. That target is one of the five failures in the archive the
 * model never returned to.
 *
 * The rule already has this exact history one step down — `[A-Z][A-Z0-9]*` used
 * to match `const D=require(…)` and sent a node SyntaxError back into the
 * transcript (2026-09-13). Tightening the NAME fixed that one; this is the same
 * false positive with a name that really is an env var.
 *
 * So the carve-out is on the VALUE, and deliberately narrow: a BARE, short,
 * all-lowercase-alphanumeric value carries no secret worth hiding. Anything
 * with a dot, a slash, a dash, an uppercase letter, a symbol or a quote stays
 * redacted, and a NAME that says credential is redacted whatever its value.
 */
describe('the env catch-all and the values that cannot be secrets', () => {
  const r = new Redactor();
  const go = (text: string) => r.redact(text, { enableSecrets: true });

  it('leaves the build knob the archive caught it mangling', () => {
    const out = go('SDL_VIDEODRIVER=dummy python -c "import pygame"');
    expect(out.text).toContain('SDL_VIDEODRIVER=dummy');
    expect(out.matches).toEqual([]);
  });

  it('and the other flags a run is made of', () => {
    for (const s of ['NODE_ENV=production', 'RUST_BACKTRACE=1', 'CGO_ENABLED=0', 'LOG_LEVEL=debug']) {
      expect(go(s).text, s).toBe(s);
    }
  });

  it('but a structured value still goes — a host is not a flag', () => {
    // Kept deliberately: `DB_HOST=prod.internal` was an existing case and the
    // conservative direction is to keep it.
    expect(go('Run with DB_HOST=prod.internal then go').text).toContain('DB_HOST=[REDACTED]');
    expect(go('AWS_REGION=us-east-1').text).toContain('AWS_REGION=[REDACTED]');
    expect(go('DATA_DIR=/var/lib/app').text).toContain('DATA_DIR=[REDACTED]');
  });

  it('and anything that does not read as a plain word', () => {
    for (const s of ['MY_VAR=aG9sZHRoaXM=', 'SOME_THING=Mixed123Case', 'A_B=this-is-long-enough-to-worry']) {
      expect(go(s).text, s).toContain('=[REDACTED]');
    }
  });

  it('a name that says credential is redacted whatever the value looks like', () => {
    // The carve-out must never reach these: the name is the strong signal.
    for (const s of ['DB_PASSWORD=hunter2', 'API_TOKEN=abc123', 'MY_SECRET=letmein', 'X_KEY=short']) {
      expect(go(s).text, s).toContain('=[REDACTED]');
    }
  });

  it('and a skipped value is not counted as a redaction', () => {
    // `redactionCount` rides in the audit log. Counting a match that changed
    // nothing would report redactions that never happened.
    expect(go('SDL_VIDEODRIVER=dummy').matches).toHaveLength(0);
    expect(go('DB_HOST=prod.internal').matches).toHaveLength(1);
  });
});
