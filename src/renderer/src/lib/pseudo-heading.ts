import { Children, isValidElement, type ReactNode } from 'react';

/**
 * Is this paragraph a heading the model wrote as bold text?
 *
 * Models reach for `**Setup**` instead of `## Setup` constantly, and giving
 * that pattern heading rhythm — space above, tucked content below, h3's size
 * and full ink — is what lets a long answer have places to hold on to without
 * asking the model for real markdown.
 *
 * But the same pattern is also how a model emphasises a whole SENTENCE, and
 * there the rule turned narration into a shout: a paragraph of prose in
 * heading size and the strongest ink, three times the weight of the answer
 * below it (user screenshot 2026-09-14). A heading is a few words. A sentence
 * is not a heading no matter how it is marked up.
 *
 * So the shape is necessary and not sufficient: the paragraph must be ONLY
 * the bold run, and that run must be short enough to be a label. The cut is
 * at 52 characters — long enough for "Ne değişti ve neden", short enough that
 * any real sentence with a verb in it falls the other side — and a trailing
 * `:` is stripped first, since that is how models write a label they mean as
 * one.
 */
const HEADING_MAX_CHARS = 52;

/** Flatten a react child tree to its text, for measuring only. */
function textOf(node: ReactNode): string {
  let out = '';
  Children.forEach(node, (child) => {
    if (typeof child === 'string' || typeof child === 'number') {
      out += String(child);
      return;
    }
    if (isValidElement<{ children?: ReactNode }>(child)) out += textOf(child.props.children);
  });
  return out;
}

/**
 * `strongType` is the component react-markdown renders `**…**` with. The
 * child's `type` is that FUNCTION, not the string 'strong' — comparing
 * against the tag name would never match, and the rule would be dead.
 */
export function isPseudoHeading(children: ReactNode, strongType: unknown): boolean {
  const kids = Children.toArray(children).filter(
    (c) => !(typeof c === 'string' && c.trim() === '')
  );
  if (kids.length !== 1) return false;
  const only = kids[0];
  if (!isValidElement<{ children?: ReactNode }>(only)) return false;
  if (only.type !== strongType) return false;
  const text = textOf(only.props.children).trim().replace(/:$/, '');
  if (!text) return false;
  return text.length <= HEADING_MAX_CHARS;
}
