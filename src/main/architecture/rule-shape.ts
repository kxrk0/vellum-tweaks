import type { ArchRule, ArchRuleKind } from '@shared/types';

/**
 * Whether the rules a file declares can be applied at all.
 *
 * `ArchitectureLoader` checks that `rules:` is a list and then casts it. Each
 * entry is a hand-written policy statement, and a typo in one of them is not
 * a typo in one of them — measured against the real validator:
 *
 *   kind: forbidden_import   ->  validateProposed THREW `v is not iterable`
 *
 * `evaluateRule` is an exhaustive switch over five kinds with no `default`, so
 * an unknown kind falls off the end and returns `undefined`; the caller does
 * `violations.push(...v)`, which throws, which aborts the loop over EVERY
 * rule; and `file-ops.ts` catches that into `[]`. One misspelled kind
 * therefore switched off every rule in the file, in silence, which is the
 * exact failure the loader's own comment says it exists to prevent.
 *
 * A missing def is the quieter half of the same thing: `kind:
 * forbidden-import` with no `forbiddenImport:` block returns `[]` from its own
 * evaluator and never fires. Written by hand in a minute of using the feature.
 *
 * So the file is refused as a whole, and the reason names the rule. That is
 * stricter than dropping the bad entry and applying the rest, deliberately:
 * an architecture file is a short policy document, a partially applied one is
 * indistinguishable from a fully applied one from the outside, and refusing
 * it is only LOUDER than today — where the same typo already disabled
 * everything and said nothing. Both hosts report `lastError()` now.
 */

const KINDS: ReadonlySet<string> = new Set<ArchRuleKind>([
  'layer',
  'naming',
  'forbidden-import',
  'required-import',
  'custom',
]);

/** The block each kind needs to do anything. `custom` is deferred by design. */
const REQUIRED_BLOCK: Partial<Record<ArchRuleKind, keyof ArchRule>> = {
  layer: 'layers',
  naming: 'naming',
  'forbidden-import': 'forbiddenImport',
  'required-import': 'requiredImport',
};

/** A rule's label for a message, when it has one worth printing. */
function labelOf(rule: Record<string, unknown>, index: number): string {
  const id = rule['id'];
  return typeof id === 'string' && id.trim() ? `\`${id}\`` : `rule #${index + 1}`;
}

/**
 * Everything wrong with the declared rules, in file order.
 *
 * Empty means every rule can be applied. It does NOT mean every rule will
 * fire — a `layer` rule whose paths match nothing is a correct rule about
 * nothing, and that is the author's business.
 */
export function ruleProblems(rules: readonly unknown[]): string[] {
  const problems: string[] = [];
  rules.forEach((raw, i) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      problems.push(`rule #${i + 1} is not a mapping`);
      return;
    }
    const rule = raw as Record<string, unknown>;
    const label = labelOf(rule, i);

    const kind = rule['kind'];
    if (typeof kind !== 'string' || !KINDS.has(kind)) {
      problems.push(
        `${label} declares kind \`${String(kind)}\`, which is not one of ` +
          `layer, naming, forbidden-import, required-import, custom`
      );
      return;
    }

    const id = rule['id'];
    if (typeof id !== 'string' || !id.trim()) {
      problems.push(`rule #${i + 1} has no \`id:\`, so a violation could not name it`);
    }

    const block = REQUIRED_BLOCK[kind as ArchRuleKind];
    if (block && !rule[block]) {
      problems.push(`${label} is kind \`${kind}\` with no \`${block}:\` block, so it can never fire`);
    }
  });
  return problems;
}

/** How many problems a message names before it says "and N more". */
const MAX_NAMED = 3;

/**
 * One sentence for `lastError()`, or null when the rules are applicable.
 *
 * Bounded: this reaches a `vellum doctor` row and a desktop toast, and a file
 * with twenty broken rules has one thing to say, not twenty.
 *
 * The PROBLEM comes first and the consequence after. Written the other way
 * round it read `architecture.yaml declares 2 rule problem(s), so no rule is
 * in effect: rule #1 has no \`id…` — doctor's row trims a reason at 90
 * characters, and the sixty-eight spent on the preamble left the reader the
 * count and none of the content.
 */
export function ruleProblemSummary(rules: readonly unknown[]): string | null {
  const problems = ruleProblems(rules);
  if (problems.length === 0) return null;
  const named = problems.slice(0, MAX_NAMED).join('; ');
  const rest = problems.length - Math.min(problems.length, MAX_NAMED);
  const tail = rest > 0 ? ` (and ${rest} more)` : '';
  return `${named}${tail} — so no rule in architecture.yaml is in effect.`;
}
