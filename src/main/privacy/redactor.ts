import type { RedactionMatch, RedactionResult } from '../../shared/types';

interface PatternDef {
  kind: RedactionMatch['kind'];
  re: RegExp;
  replacement: (match: string) => string;
}

const PATTERNS: PatternDef[] = [
  {
    /**
     * The `sk-` family, and the one it used to miss.
     *
     * `sk-[a-zA-Z0-9]{32,}` allows no hyphen after the prefix, so
     * `sk-or-v1-<hex>` — OPENROUTER — failed it at the first `-`, two
     * characters in, and matched neither `sk-ant-` nor `sk-proj-` either.
     * Measured across 500 requests, this machine is 100% Ollama Cloud and
     * OpenRouter: the single credential most likely to appear in an outbound
     * transcript here was the only one in the family not redacted.
     *
     * The general form allows `_` and `-` after the first character, so a new
     * vendor prefix in this family is covered without another alternative.
     * `\b` is what keeps it off ordinary prose: `task-oriented` and
     * `risk-assessment` have no word boundary before their `sk`, because the
     * character in front of it is a letter.
     *
     * `sk-ant-` keeps its own, shorter alternative — Anthropic keys are long,
     * but the general form asks for 30 characters and there is no reason to
     * make a credential prove its length.
     */
    kind: 'api-key',
    re: /\b(sk-ant-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9][A-Za-z0-9_-]{30,}|gsk_[A-Za-z0-9]{40,})\b/g,
    replacement: () => '[REDACTED:api-key]'
  },
  {
    kind: 'aws',
    re: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replacement: () => '[REDACTED:aws-key]'
  },
  {
    kind: 'token',
    re: /\b(ghp_|gho_|ghu_|ghs_|ghr_|github_pat_|glpat-)[A-Za-z0-9_-]{20,}\b/g,
    replacement: () => '[REDACTED:token]'
  },
  {
    // Slack legacy + bot + user + admin tokens. All share the xox? prefix
    // and a long alphanumeric body separated by dashes.
    kind: 'token',
    re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
    replacement: () => '[REDACTED:token]'
  },
  {
    // Google API keys — 39 chars total: `AIza` + 35 of [A-Za-z0-9_-].
    kind: 'api-key',
    re: /\bAIza[0-9A-Za-z_-]{35}\b/g,
    replacement: () => '[REDACTED:api-key]'
  },
  {
    // npm automation/publish tokens — `npm_` followed by 36 alphanumerics.
    kind: 'token',
    re: /\bnpm_[A-Za-z0-9]{36}\b/g,
    replacement: () => '[REDACTED:token]'
  },
  {
    // Stripe secret + publishable + restricted keys (test + live env).
    // Public `pk_` keys are still credentials we don't want flowing to
    // an LLM transcript, so they're in scope here.
    kind: 'api-key',
    re: /\b(sk|pk|rk)_(test|live)_[0-9a-zA-Z]{24,}\b/g,
    replacement: () => '[REDACTED:api-key]'
  },
  {
    kind: 'private-key',
    re: /-----BEGIN (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----[\s\S]+?-----END (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g,
    replacement: () => '[REDACTED:private-key]'
  },
  {
    // Catch-all for SHOUTY_ENV_VAR=value pairs that aren't covered by a more
    // specific token regex above. The negative-lookahead skips values that a
    // prior pass already redacted, so the label produced by api-key/token/aws
    // (e.g. `[REDACTED:api-key]`) survives this pass intact.
    //
    // The value alternation includes quoted forms BEFORE the bare-token form:
    // a quoted secret like `DB_PASSWORD="hunter2"` used to slip through because
    // the bare charset stops at the opening quote (it can't begin on a `"` it
    // excludes), leaving the value un-redacted in the outbound transcript.
    //
    // The NAME has to look like an environment variable, which `[A-Z][A-Z0-9_]*`
    // did not: it matched any capital, so `const D=require('better-sqlite3')`
    // in a shell command came back as `const D=[REDACTED]'better-sqlite3')` and
    // the model, reading its own transcript, re-sent that and got a node
    // SyntaxError (measured twice in one run, 2026-09-13). A real env name is
    // either underscore-separated or ends in a word that names a credential.
    kind: 'env',
    re: /\b([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+|[A-Z0-9]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD|CREDENTIALS?|AUTH))=(?!\[REDACTED)("[^"]*"|'[^']*'|`[^`]*`|[^\s"'`,;]+)/g,
    /**
     * The NAME is a weak signal, so the VALUE gets a look.
     *
     * `SDL_VIDEODRIVER=dummy` came back as `SDL_VIDEODRIVER=[REDACTED]` in the
     * model's own transcript (this machine's archive, 2026-09-21) — and the
     * redactor runs on the OUTBOUND prompt, so the value is gone from the
     * history the model reasons over: it cannot vary the flag, reproduce the
     * run, or see what it set. That target is one of five failures in the
     * archive the model never returned to. The rule already has this history
     * one step down: `[A-Z][A-Z0-9]*` used to match `const D=require(…)` and
     * fed a node SyntaxError back into the transcript (2026-09-13).
     *
     * So: a name that NAMES a credential is redacted whatever it holds, and
     * otherwise a bare, short, all-lowercase-alphanumeric value is left alone
     * — a build knob is not a secret. Anything with a dot, a slash, a dash, an
     * uppercase letter, a symbol or a quote still goes, which keeps
     * `DB_HOST=prod.internal` and `DATABASE_URL=postgres://…` redacted.
     */
    replacement: (m) => {
      const eq = m.indexOf('=');
      const name = m.slice(0, eq);
      const value = m.slice(eq + 1);
      if (/KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD|CREDENTIALS?|AUTH/.test(name)) {
        return `${name}=[REDACTED]`;
      }
      if (/^[a-z0-9]{1,12}$/.test(value)) return m;
      return `${name}=[REDACTED]`;
    }
  },
  {
    kind: 'email',
    re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: () => '[REDACTED:email]'
  },
  {
    kind: 'phone',
    re: /(?:\+?\d{1,3}[\s-]?)?\(?\d{3}\)?[\s-]?\d{3}[\s-]?\d{4}/g,
    replacement: () => '[REDACTED:phone]'
  },
];

const SECRET_KINDS: ReadonlySet<RedactionMatch['kind']> = new Set([
  'api-key', 'aws', 'token', 'private-key', 'env'
]);
const PII_KINDS: ReadonlySet<RedactionMatch['kind']> = new Set(['email', 'phone']);

/** Credential-class kinds only — `env`/`email`/`phone` are far too
 *  false-positive-prone to hard-block a commit on. */
const COMMIT_BLOCKING_KINDS: ReadonlySet<RedactionMatch['kind']> = new Set([
  'api-key', 'aws', 'token', 'private-key'
]);

export interface SecretHit {
  kind: RedactionMatch['kind'];
  /** First few characters only — never echo the full credential anywhere. */
  sample: string;
}

/** Scan text for high-confidence credentials (used by the commit gate). */
export function findSecrets(text: string): SecretHit[] {
  const hits: SecretHit[] = [];
  for (const def of PATTERNS) {
    if (!COMMIT_BLOCKING_KINDS.has(def.kind)) continue;
    def.re.lastIndex = 0;
    for (const m of text.matchAll(def.re)) {
      hits.push({ kind: def.kind, sample: `${m[0].slice(0, 8)}…` });
    }
    def.re.lastIndex = 0;
  }
  return hits;
}

export interface RedactorOptions {
  enableSecrets?: boolean;
  enablePii?: boolean;
  enablePaths?: boolean;
  workspaceRoot?: string | null;
}

export class Redactor {
  redact(text: string, opts: RedactorOptions): RedactionResult {
    const matches: RedactionMatch[] = [];
    const passes: PatternDef[] = [];

    if (opts.enableSecrets ?? true) {
      for (const p of PATTERNS) {
        if (SECRET_KINDS.has(p.kind)) passes.push(p);
      }
    }
    if (opts.enablePii) {
      for (const p of PATTERNS) {
        if (PII_KINDS.has(p.kind)) passes.push(p);
      }
    }

    let result = text;
    for (const def of passes) {
      // Reset lastIndex to avoid stateful regex bugs across calls.
      def.re.lastIndex = 0;
      result = result.replace(def.re, (m, ..._args) => {
        // _args: captured groups..., offset, fullString
        const offset = (_args[_args.length - 2] as number) ?? 0;
        const replacement = def.replacement(m);
        // A rule that hands the text back has DECLINED — see the env
        // catch-all, which matches on a name and then looks at the value.
        // Counting that as a redaction would put it in `redactionCount`, which
        // rides in the audit log: a number of redactions that never happened.
        if (replacement === m) return m;
        matches.push({ start: offset, end: offset + m.length, kind: def.kind, replacement });
        return replacement;
      });
      def.re.lastIndex = 0;
    }

    if (opts.enablePaths && opts.workspaceRoot) {
      const normalized = opts.workspaceRoot.replace(/\\/g, '/');
      const escaped = normalized.replace(/[.+^${}()|[\]\\]/g, '\\$&');
      const wsRe = new RegExp(escaped, 'g');
      result = result.replace(wsRe, '<workspace>');

      const home = process.env['HOME'] ?? process.env['USERPROFILE'];
      if (home) {
        const homeNorm = home.replace(/\\/g, '/').replace(/[.+^${}()|[\]\\]/g, '\\$&');
        result = result.replace(new RegExp(homeNorm, 'g'), '<home>');
      }
    }

    return { text: result, matches };
  }

  redactInputObject<T>(input: T, opts: RedactorOptions): { value: T; matches: RedactionMatch[] } {
    const allMatches: RedactionMatch[] = [];
    const visit = (v: unknown): unknown => {
      if (typeof v === 'string') {
        const r = this.redact(v, opts);
        allMatches.push(...r.matches);
        return r.text;
      }
      if (Array.isArray(v)) return v.map(visit);
      if (v !== null && typeof v === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
          out[k] = visit(val);
        }
        return out;
      }
      return v;
    };
    return { value: visit(input) as T, matches: allMatches };
  }
}
