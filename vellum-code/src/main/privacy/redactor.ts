import type { RedactionMatch, RedactionResult } from '../../shared/types';

interface PatternDef {
  kind: RedactionMatch['kind'];
  re: RegExp;
  replacement: (match: string) => string;
}

const PATTERNS: PatternDef[] = [
  {
    kind: 'api-key',
    re: /\b(sk-[a-zA-Z0-9]{32,}|sk-ant-[a-zA-Z0-9-]{20,})\b/g,
    replacement: () => '[REDACTED:api-key]'
  },
  {
    kind: 'aws',
    re: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replacement: () => '[REDACTED:aws-key]'
  },
  {
    kind: 'token',
    re: /\b(ghp_|github_pat_|glpat-)[A-Za-z0-9_-]{20,}\b/g,
    replacement: () => '[REDACTED:token]'
  },
  {
    kind: 'private-key',
    re: /-----BEGIN (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----[\s\S]+?-----END (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g,
    replacement: () => '[REDACTED:private-key]'
  },
  {
    kind: 'env',
    re: /\b([A-Z][A-Z0-9_]*)=([^\s"'`,;]+)/g,
    replacement: (m) => `${m.split('=')[0]}=[REDACTED]`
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
