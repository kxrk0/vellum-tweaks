import type { ClaudeMdLoaded, ClaudeMdSource } from '@shared/types';

/**
 * The instruction cascade, as something a person can audit.
 *
 * `CLAUDE.md` / `AGENTS.md` are loaded from four places — the user's global
 * file, every ancestor directory, the project root, and a local override — and
 * every fragment rides in the CACHEABLE half of the system prompt on every
 * single request. `claudemd.getLoaded` answers exactly that, and nothing ever
 * asked: a user wondering why the agent insists on something had no way to see
 * which file says it, and no way to see what the instructions cost.
 *
 * Cost is the part worth showing. This install's own audit log is 880 requests
 * at 188 input tokens per output token; the cascade is paid on every one of
 * them.
 */

/** Grouped digits that do not follow the machine's locale: this string goes
 *  into a prompt, and the same workspace should read the same everywhere. */
const group = (n: number): string => n.toLocaleString('en-US');

const SOURCE_LABEL: Record<string, string> = {
  global: 'global',
  ancestor: 'ancestor',
  project: 'project',
  local: 'local (not committed)',
};

/** Shortest path that still says which file it is. */
export function shortPath(path: string, root: string | null): string {
  const norm = path.replace(/\\/g, '/');
  if (root) {
    const r = root.replace(/\\/g, '/').replace(/\/$/, '');
    if (norm.toLowerCase().startsWith(r.toLowerCase() + '/')) return norm.slice(r.length + 1);
  }
  const parts = norm.split('/');
  return parts.length <= 3 ? norm : `…/${parts.slice(-3).join('/')}`;
}

export function formatClaudeMd(loaded: ClaudeMdLoaded, root: string | null): string {
  if (loaded.fragments.length === 0) {
    return [
      '# Instruction files',
      '',
      'None in effect. The agent is running on its built-in prompt alone.',
      '',
      '_Add a `CLAUDE.md` or `AGENTS.md` at the project root — `/init` writes one from what the repo actually does._',
    ].join('\n');
  }

  // Heaviest first: the question behind this list is usually "what is all this
  // costing me", and the answer is at the top.
  const sorted = [...loaded.fragments].sort((a, b) => b.tokens - a.tokens);
  const lines = sorted.map((f) => {
    const label = SOURCE_LABEL[f.source as ClaudeMdSource] ?? String(f.source);
    const first = f.body.split('\n').find((l) => l.trim().length > 0)?.trim().slice(0, 80) ?? '';
    return `- **${shortPath(f.path, root)}** · ${label} · ~${group(f.tokens)} tokens${first ? `\n  _${first}_` : ''}`;
  });

  return [
    `# Instruction files (${loaded.fragments.length})`,
    '',
    ...lines,
    '',
    `**~${group(loaded.totalTokens)} tokens** on every request in this workspace — the cascade sits in the cacheable half of the system prompt.`,
  ].join('\n');
}

/** The one-line form the reload toast uses. */
export function claudeMdReloadLine(loaded: ClaudeMdLoaded): string {
  const n = loaded.fragments.length;
  if (n === 0) return 'Instruction files reloaded — none in effect now.';
  return `Instruction files reloaded — ${n} file${n === 1 ? '' : 's'}, ~${group(loaded.totalTokens)} tokens.`;
}
