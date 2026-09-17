// Turn a range of commits into a release note somebody would read.
//
// The old generator grouped commits by conventional-commit TYPE and printed
// every one as a bullet: thirty lines of "Features / Fixes / Other" for a
// normal release. Each line was fine — the commit subjects in this repo are
// written as sentences — but thirty of them stacked up is a list nobody reads,
// and it buried the two or three things the release was actually about.
//
// So the shape changes rather than the content. A release is:
//
//   a lede        — what this one is about, in one sentence, derived from the
//                   facts (how many changes, and where they landed)
//   themes        — the busiest areas, each a short paragraph made of its own
//                   commit subjects joined into prose
//   a closing line — everything else, counted rather than listed
//   the full list  — under one heading, so nothing is lost
//
// Nothing here invents a claim. Every sentence in a theme is a commit subject
// this repository already wrote; the generator only decides what leads, what
// follows and what gets counted instead of spelled out.
//
// The site's `lib/changelog.ts` already renders prose above the first `###` as
// the release summary and takes its opening sentence as the one-line preview,
// so this shape lands there with no change to the page.

/** Types that describe the product. Anything else is housekeeping. */
const PRODUCT_TYPES = new Set(['feat', 'fix', 'perf', 'sec', 'security', 'revert']);

/**
 * How many areas get a paragraph of their own before the rest are counted.
 *
 * Six rather than four: a busy release put fifty-five of seventy-three changes
 * behind one counted line, which is the bullet dump's problem inverted — too
 * little said instead of too much. An area with a single commit is still not a
 * theme; it belongs in the count.
 */
const MAX_THEMES = 6;

/** How many subjects one theme paragraph carries before it stops listing. */
const MAX_PER_THEME = 3;

const NUMBER_WORDS = [
  'no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve',
];

/** Small numbers read better as words in a sentence; large ones do not. */
export function spell(n) {
  return n < NUMBER_WORDS.length ? NUMBER_WORDS[n] : String(n);
}

/** `feat(file ops): a SEARCH miss teaches its own fix` → parts. */
export function parseCommit(line) {
  const m = line.match(/^(\w+)(?:\(([^)]*)\))?(!?):\s*(.+)$/);
  if (!m) return null;
  const [, type, scope, breaking, subject] = m;
  return {
    type: type.toLowerCase(),
    scope: (scope ?? '').trim(),
    breaking: breaking === '!',
    subject: subject.trim(),
  };
}

/** "file ops" → "File ops"; "git+github" → "Git + GitHub" stays as written. */
export function titleise(scope) {
  if (!scope) return 'Elsewhere';
  return scope.charAt(0).toUpperCase() + scope.slice(1);
}

/** A subject becomes a sentence: leading capital, one full stop. */
export function asSentence(subject) {
  const trimmed = subject.replace(/[.\s]+$/, '');
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1) + '.';
}

/** "a, b and c" — an Oxford-free list, because these are read aloud. */
export function joinNames(names) {
  if (names.length === 0) return '';
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * Group the product commits by scope, busiest first.
 *
 * Ties break on the order they appear, which is newest-first out of `git log`,
 * so a tie favours what shipped last.
 */
export function groupByScope(commits) {
  const byScope = new Map();
  for (const c of commits) {
    const key = c.scope || '';
    if (!byScope.has(key)) byScope.set(key, []);
    byScope.get(key).push(c);
  }
  return [...byScope.entries()]
    .map(([scope, items]) => ({ scope, items }))
    .sort((a, b) => b.items.length - a.items.length);
}

/**
 * The whole release note for one version.
 *
 * `commits` are raw subject lines, newest first.
 */
export function buildRelease({ version, date, commits }) {
  const parsed = commits.map(parseCommit).filter(Boolean);
  const product = parsed.filter((c) => PRODUCT_TYPES.has(c.type));
  const housekeeping = parsed.length - product.length;
  const unparsed = commits.length - parsed.length;

  const out = [`## v${version} — ${date}`, ''];

  if (product.length === 0) {
    // A release that is all housekeeping should say so rather than pretend.
    out.push(
      `Housekeeping: ${spell(housekeeping + unparsed)} internal ${
        housekeeping + unparsed === 1 ? 'change' : 'changes'
      }, nothing that changes how the app behaves.`,
      ''
    );
    return { markdown: out.join('\n'), themes: [], product, housekeeping };
  }

  const groups = groupByScope(product);
  // An area with one commit is not a theme — it is a line in the count.
  const themes = groups.filter((g) => g.items.length > 1).slice(0, MAX_THEMES);
  const rest = groups.filter((g) => !themes.includes(g));
  const restCount = rest.reduce((n, g) => n + g.items.length, 0);
  const breaking = product.filter((c) => c.breaking);

  // ---- the lede: what this release is about, from facts only ----
  // When nothing recurs there are no themes, so the areas themselves lead —
  // a release of four unrelated fixes still has somewhere to point.
  const leadFrom = themes.length > 0 ? themes : groups;
  const leadNames = leadFrom.slice(0, 2).map((g) => titleise(g.scope).toLowerCase());
  const total = product.length;
  const count = spell(total);
  const Count = count.charAt(0).toUpperCase() + count.slice(1);
  out.push(
    leadNames.length > 0
      ? `${Count} ${total === 1 ? 'change' : 'changes'}, ${
          total === 1 ? 'in' : `most of them in ${joinNames(leadNames)}`
        }${total === 1 ? ` ${leadNames[0]}` : ''}.`
      : `${Count} ${total === 1 ? 'change' : 'changes'}.`,
    ''
  );

  if (breaking.length > 0) {
    out.push(
      `**Breaking:** ${joinNames(breaking.map((c) => asSentence(c.subject).replace(/\.$/, '')))}.`,
      ''
    );
  }

  // ---- the themes ----
  for (const g of themes) {
    const shown = g.items.slice(0, MAX_PER_THEME).map((c) => asSentence(c.subject));
    const hidden = g.items.length - shown.length;
    const tail =
      hidden > 0
        ? ` ${spell(hidden).charAt(0).toUpperCase() + spell(hidden).slice(1)} more ${
            hidden === 1 ? 'change' : 'changes'
          } here.`
        : '';
    out.push(`**${titleise(g.scope)}.** ${shown.join(' ')}${tail}`, '');
  }

  // ---- what is counted instead of spelled out ----
  const closing = [];
  if (restCount > 0) {
    const names = joinNames(rest.slice(0, 3).map((g) => titleise(g.scope).toLowerCase()));
    closing.push(
      `${spell(restCount).charAt(0).toUpperCase() + spell(restCount).slice(1)} smaller ${
        restCount === 1 ? 'change' : 'changes'
      }${names ? ` across ${names}` : ''}`
    );
  }
  if (housekeeping + unparsed > 0) {
    closing.push(
      `${spell(housekeeping + unparsed)} internal ${
        housekeeping + unparsed === 1 ? 'change' : 'changes'
      }`
    );
  }
  // Semicolons, not "and": the first clause usually ends in an "and" of its
  // own ("across index, marginalia and updater"), and two of them collide.
  if (closing.length > 0) out.push(`_${closing.join('; ')}._`, '');

  return { markdown: out.join('\n'), themes, product, housekeeping };
}

/** The exhaustive record, under one heading, so nothing is lost. */
export function buildFullList(commits) {
  const parsed = commits.map(parseCommit).filter(Boolean);
  const product = parsed.filter((c) => PRODUCT_TYPES.has(c.type));
  if (product.length === 0) return '';
  // A blank line first: the summary ends on one newline, and a heading that
  // touches the paragraph above it is not a heading in every parser.
  const lines = ['', '### Everything in this release', ''];
  for (const c of product) {
    lines.push(`- ${c.scope ? `**${c.scope}**: ` : ''}${c.subject}`);
  }
  lines.push('');
  return lines.join('\n');
}
