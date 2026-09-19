import { describe, it, expect, beforeEach } from 'vitest';
import {
  candidateSelectors,
  selectorMissMessage,
  pickExpression,
  waitMissSuffix,
  CANDIDATES_FN_SOURCE,
  CANDIDATE_CAP,
} from './selector-miss';

/**
 * A selector that matched nothing used to answer `no element matches
 * .submit-btn` and stop there. The model's only move is another guess, and
 * each guess is a whole turn. These pin what it gets instead.
 */
function page(html: string): Document {
  document.body.innerHTML = html;
  return document;
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('what the page offers', () => {
  it('prefers an id, then a test id, then tag plus classes', () => {
    const doc = page(`
      <button id="save">Save</button>
      <button data-testid="cancel-btn">Cancel</button>
      <button class="btn primary">Publish</button>
    `);
    const found = candidateSelectors(doc, CANDIDATE_CAP);
    expect(found[0]).toContain('#save');
    expect(found[1]).toContain('[data-testid="cancel-btn"]');
    expect(found[2]).toContain('button.btn.primary');
  });

  it('carries the visible label, so the model can tell them apart', () => {
    const doc = page('<button id="a">  Delete   project </button>');
    expect(candidateSelectors(doc, CANDIDATE_CAP)[0]).toBe('#a — "Delete project"');
  });

  it('falls back to aria-label and placeholder when there is no text', () => {
    const doc = page(`
      <button id="x" aria-label="Close dialog"></button>
      <input id="q" placeholder="Search issues">
    `);
    const found = candidateSelectors(doc, CANDIDATE_CAP);
    expect(found[0]).toContain('Close dialog');
    expect(found[1]).toContain('Search issues');
  });

  it('skips generated class names, which are not a selector anyone can reuse', () => {
    const doc = page('<button class="sc-1a2b3c css-9xk2 btn">Go</button>');
    expect(candidateSelectors(doc, CANDIDATE_CAP)[0]).toContain('button.btn');
  });

  it('leaves out what cannot be interacted with', () => {
    const doc = page(`
      <button id="visible">Yes</button>
      <button id="none" style="display:none">No</button>
      <button id="invisible" style="visibility:hidden">Also no</button>
      <button id="attr" hidden>Nor this</button>
    `);
    expect(candidateSelectors(doc, CANDIDATE_CAP)).toEqual(['#visible — "Yes"']);
  });

  it('keeps an element that is merely scrolled out of view', () => {
    // A box test would drop this one, and the model can scroll to it.
    const doc = page('<button id="far" style="position:absolute; top:5000px">Down there</button>');
    expect(candidateSelectors(doc, CANDIDATE_CAP)).toEqual(['#far — "Down there"']);
  });

  it('stops at the cap rather than dumping the page', () => {
    const many = Array.from({ length: 30 }, (_, i) => `<button id="b${i}">B${i}</button>`).join('');
    expect(candidateSelectors(page(many), CANDIDATE_CAP)).toHaveLength(CANDIDATE_CAP);
  });
});

describe('the message', () => {
  it('names the selector and the way out', () => {
    const msg = selectorMissMessage('.submit-btn', ['#save — "Save"']);
    expect(msg).toContain('.submit-btn');
    expect(msg).toContain('#save');
    expect(msg).toContain('read the page');
  });

  it('says the page is empty rather than listing nothing', () => {
    const msg = selectorMissMessage('.submit-btn', []);
    expect(msg).toMatch(/no buttons, links or inputs/);
    expect(msg).toContain('wait_for');
  });
});

describe('the source injected into the guest', () => {
  it('is the same function, and closes over nothing', () => {
    // It runs in a page with no module system and no access to this bundle.
    expect(CANDIDATES_FN_SOURCE).toContain('function candidateSelectors');
    expect(CANDIDATES_FN_SOURCE).not.toMatch(/\bimport\b|\brequire\(/);
    // Evaluated standalone, it still behaves — which is the whole contract.
    const fn = new Function(`return (${CANDIDATES_FN_SOURCE})`)() as typeof candidateSelectors;
    expect(fn(page('<a href="/x" id="link">Docs</a>'), 5)).toEqual(['#link — "Docs"']);
  });
});

/**
 * The expression that actually runs in the guest.
 *
 * It is assembled from string fragments, so a composition mistake is a syntax
 * error that only surfaces inside the webview — where the failure reads as
 * "browser click failed" and nothing else. Evaluated here against a real DOM.
 */
describe('the expression injected for a selector action', () => {
  const run = (expr: string): unknown => new Function(`return ${expr}`).call(undefined);

  it('returns the element when the selector matches', () => {
    page('<button id="save">Save</button>');
    expect(run(pickExpression('#save'))).toBe(document.getElementById('save'));
  });

  it('throws a message naming the page when it does not', () => {
    page('<button id="save">Save</button><a href="/docs" id="docs">Docs</a>');
    expect(() => run(pickExpression('.submit-btn'))).toThrow(/no element matches \.submit-btn/);
    expect(() => run(pickExpression('.submit-btn'))).toThrow(/#save — "Save"/);
    expect(() => run(pickExpression('.submit-btn'))).toThrow(/#docs — "Docs"/);
    expect(() => run(pickExpression('.submit-btn'))).toThrow(/read the page/);
  });

  /**
   * The empty page, which is the common real case and the one the injected
   * template never had a branch for.
   *
   * `selectorMissMessage` says "it may not have rendered yet. Use wait_for"
   * and its test has asserted that since it was written. The renderer never
   * called it: `pickExpression` composed the same sentence a second time, as
   * a string, without the empty branch — so on a page that had not rendered
   * the model read "What this page offers: " and "Use one of those selectors"
   * with none to use. The advice existed, was tested, and never shipped.
   */
  it('tells the model to wait when the page offers nothing at all', () => {
    page('<div>loading…</div>');
    expect(() => run(pickExpression('.submit-btn'))).toThrow(/no buttons, links or inputs at all/);
    expect(() => run(pickExpression('.submit-btn'))).toThrow(/wait_for/);
  });

  it('is the same sentence the tested builder produces', () => {
    page('<button id="save">Save</button>');
    let thrown = '';
    try {
      run(pickExpression('.submit-btn'));
    } catch (e) {
      thrown = e instanceof Error ? e.message : String(e);
    }
    expect(thrown).toBe(selectorMissMessage('.submit-btn', candidateSelectors(document, CANDIDATE_CAP)));
  });

  it('survives a selector with quotes in it', () => {
    page('<button id="x">X</button>');
    expect(() => run(pickExpression('[data-label="it\'s here"]'))).toThrow(/no element matches/);
  });

  it('wait_for says what appeared instead', () => {
    expect(waitMissSuffix('#save — "Save"')).toContain('#save');
    expect(waitMissSuffix('')).toMatch(/no buttons, links or inputs/);
  });
});
