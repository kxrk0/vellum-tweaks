import type { ArchitectureConfig, ArchRuleViolation } from '@shared/types';

/**
 * The project's own rules, and whether the repository obeys them right now.
 *
 * `ArchitectureValidator` runs on every agent write and its violations ride
 * into the write's result, so the rules are live. What nothing could answer
 * was the question a user asks first: are my rules even ON? A YAML typo used
 * to switch all of them off in silence — the loader reports that now, and this
 * is where it surfaces.
 */

export interface ArchitectureView {
  config: ArchitectureConfig;
  /** Why the rules are off, when they are. */
  error: string | null;
  violations: ArchRuleViolation[];
}

export function formatArchitecture(view: ArchitectureView): string {
  const { config, error, violations } = view;

  if (error) {
    return [
      '# Architecture rules — NOT IN EFFECT',
      '',
      error,
      '',
      '_Every rule is off until the file parses. Fix it and it reloads on save._',
    ].join('\n');
  }

  if (config.rules.length === 0) {
    return [
      '# Architecture rules',
      '',
      'None declared. `.vellum/architecture.yaml` is where they go — layers, forbidden and required imports, naming — and the agent is told about a violation on every write that causes one.',
    ].join('\n');
  }

  const bySeverity = (s: string): number => (s === 'error' ? 0 : s === 'warning' ? 1 : 2);
  const rules = [...config.rules].sort((a, b) => bySeverity(a.severity) - bySeverity(b.severity));
  const ruleLines = rules.map(
    (r) => `- **${r.id}** · ${r.kind} · ${r.severity} — ${r.description}`
  );

  const errors = violations.filter((v) => v.severity === 'error');
  const warnings = violations.filter((v) => v.severity === 'warning');
  const shown = [...errors, ...warnings].slice(0, 20);
  const violationLines =
    violations.length === 0
      ? ['', '**The workspace passes every rule.**']
      : [
          '',
          `**${errors.length} error(s), ${warnings.length} warning(s)** in the workspace right now:`,
          ...shown.map(
            (v) =>
              `- ${v.severity.toUpperCase()} \`${v.path}${v.line ? `:${v.line}` : ''}\` — ${v.message} [${v.ruleId}]`
          ),
          ...(violations.length > shown.length
            ? [`- _… and ${violations.length - shown.length} more_`]
            : []),
        ];

  return [
    `# Architecture rules (${config.rules.length})`,
    '',
    ...ruleLines,
    ...violationLines,
  ].join('\n');
}

/** The one-line form the reload toast uses. */
export function architectureReloadLine(config: ArchitectureConfig, error: string | null): string {
  if (error) return `architecture.yaml is not in effect — ${error}`;
  const n = config.rules.length;
  return n === 0
    ? 'architecture.yaml reloaded — no rules declared.'
    : `architecture.yaml reloaded — ${n} rule${n === 1 ? '' : 's'} in effect.`;
}
