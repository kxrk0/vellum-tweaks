/**
 * Every string a source file quotes, as a Set, so a gate can ask about
 * thousands of names without scanning the corpus once per name.
 *
 * The i18n dead-key gate asked `haystack.includes("'" + k + "'")` for 1,296
 * keys against 7.1 MB of joined source, three quote styles each — measured at
 * **2,108 ms of pure CPU** while the file reads that produced the haystack
 * took 49 ms. In isolation that is slow; under a full parallel run, with
 * workers competing for cores, it reached the 25 s wall and failed about one
 * run in six. Widening the timeout is the fix that hides it.
 *
 * `quotedLiterals` builds the same answer in **37 ms** and each lookup is a
 * Set hit. The equivalence is by construction rather than by luck: if
 * `'<k>'` occurs anywhere in the text, then some index i holds that opening
 * quote, and the NEXT quote of the same kind is exactly the closing one — so
 * the pair (i, next) yields `<k>` and nothing else can. Scanning from EVERY
 * quote position rather than from every second one is what makes that hold:
 * in `'a'b'` the pairs are (0,2) and (2,4), so both `a` and `b` are found,
 * and a paired scan would see only `a`.
 *
 * It is deliberately as loose as the substring check it replaces. A literal
 * inside a comment counts, because it counted before; this is a speed change,
 * not a stricter rule. A gate that wants comments gone strips them first, the
 * way the source gates already do.
 */

/** The three ways JavaScript quotes a string. */
const QUOTES = ["'", '"', '`'] as const;

export function quotedLiterals(source: string): Set<string> {
  const out = new Set<string>();
  for (const q of QUOTES) {
    let i = source.indexOf(q);
    while (i !== -1) {
      const j = source.indexOf(q, i + 1);
      if (j === -1) break;
      out.add(source.slice(i + 1, j));
      // From the NEXT quote, not from `j`: overlapping pairs are the point.
      i = source.indexOf(q, i + 1);
    }
  }
  return out;
}
