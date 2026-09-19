/**
 * What the page actually offers, for a selector that matched nothing.
 *
 * `browser` is the most-used tool in this app's own telemetry — 102 of 401
 * calls on this machine — and its selector actions failed with `no element
 * matches .submit-btn` and nothing else. The model then guesses another
 * spelling, and each guess is a whole turn: a request, a stream, a tool call.
 * The repo already learned this lesson twice, for SEARCH blocks ("a SEARCH
 * miss teaches its own fix instead of a count") and for `search_files` (whose
 * no-match message used to send the model off to escape more characters).
 *
 * So a miss answers with the interactive elements that ARE there, each as a
 * selector that can be pasted straight back into the next call.
 *
 * The listing function runs INSIDE the guest page, which has no module system
 * and no access to this bundle — it is injected as source text. Exported here
 * so there is one implementation and it can be tested against a real DOM
 * rather than asserted about in a comment.
 */

/** How many candidates are worth showing. Past a dozen the model is reading a
 *  page dump rather than a hint, and the page's own structure is the thing it
 *  should be looking at with `read`. */
export const CANDIDATE_CAP = 12;

/**
 * Interactive elements, described as selectors. Self-contained on purpose:
 * this function's SOURCE is injected into the guest, so it may not close over
 * anything in this module.
 */
export function candidateSelectors(doc: Document, cap: number): string[] {
  const out: string[] = [];
  const nodes = doc.querySelectorAll(
    'button, a[href], input, textarea, select, [role="button"], [role="link"], [data-testid]'
  );
  for (const node of Array.from(nodes)) {
    const el = node as HTMLElement;
    // Skip what cannot be interacted with, judged on the element's OWN
    // computed style rather than on its box. A box test reads "scrolled out of
    // view" as hidden, and the model can scroll; an element hidden by an
    // ANCESTOR is still listed, which costs one wasted call — far less than
    // dropping the target this whole message exists to hand over.
    const style = el.ownerDocument.defaultView?.getComputedStyle(el);
    if (style && (style.display === 'none' || style.visibility === 'hidden')) continue;
    if (el.hasAttribute('hidden')) continue;

    let selector: string;
    const testId = el.getAttribute('data-testid');
    if (el.id) selector = `#${el.id}`;
    else if (testId) selector = `[data-testid="${testId}"]`;
    else {
      const classes = Array.from(el.classList)
        .filter((c) => !/^(ng|css|sc|jsx)-|\d{4,}/.test(c))
        .slice(0, 2);
      selector = el.tagName.toLowerCase() + classes.map((c) => `.${c}`).join('');
      const name = el.getAttribute('name');
      if (name && selector === el.tagName.toLowerCase()) selector += `[name="${name}"]`;
    }

    const label =
      (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40) ||
      (el.getAttribute('placeholder') ?? '').slice(0, 40);
    const entry = label ? `${selector} — "${label}"` : selector;
    if (!out.includes(entry)) out.push(entry);
    if (out.length >= cap) break;
  }
  return out;
}

/** The sentence the tool hands back. Kept here so the renderer and the test
 *  agree on the wording. */
export function selectorMissMessage(selector: string, candidates: string[]): string {
  if (candidates.length === 0) {
    return (
      `no element matches ${selector}, and the page offers no buttons, links or inputs at all — ` +
      `it may not have rendered yet. Use wait_for, or read the page to see what is there.`
    );
  }
  return (
    `no element matches ${selector}. What this page offers: ${candidates.join(' | ')}. ` +
    `Use one of those selectors, or read the page if none of them is what you meant.`
  );
}

/** `candidateSelectors` as source, for injection into the guest. */
export const CANDIDATES_FN_SOURCE = String(candidateSelectors);

/**
 * `selectorMissMessage` as source, for the same reason.
 *
 * It used to be composed a SECOND time inside `pickExpression`, as a string
 * template, and the two drifted: the template has no empty-candidates branch,
 * so on a page that had not rendered — the common real case — the model read
 * "What this page offers: " with nothing after it and "Use one of those
 * selectors" with none to use. The advice that names `wait_for` existed here,
 * was asserted by a test, and never reached the model. Sending the function
 * itself means there is one wording and the test is testing what ships.
 */
export const MISS_FN_SOURCE = String(selectorMissMessage);

/** JSON-encode a value into a snippet — never interpolate raw. */
const q = (v: string): string => JSON.stringify(v);

/** The candidate list, as an expression evaluated inside the guest page. */
export const CANDIDATES_EXPR = `(${CANDIDATES_FN_SOURCE})(document, ${CANDIDATE_CAP})`;

/**
 * The expression every selector action runs in the guest: resolve the
 * selector, or throw the message above.
 *
 * Built here rather than in the listener so the page-side code has one home
 * and can be evaluated against a real DOM in a test — a template that
 * composes to a syntax error would otherwise only fail in the guest, where
 * nothing watches.
 */
export function pickExpression(selector: string): string {
  return (
    `(() => { const el = document.querySelector(${q(selector)});\n` +
    `    if (!el) throw new Error((${MISS_FN_SOURCE})(${q(selector)}, ${CANDIDATES_EXPR}));\n` +
    `    return el; })()`
  );
}

/** What `wait_for` adds to its timeout, for the same reason. */
export function waitMissSuffix(offers: string): string {
  return offers
    ? `. What the page offers now: ${offers}`
    : ' — and the page offers no buttons, links or inputs at all';
}
