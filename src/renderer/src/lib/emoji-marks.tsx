import { Children, isValidElement, type ReactNode } from 'react';

/**
 * Emoji in a model's answer, turned into the interface's own marks.
 *
 * The prompt tells the model not to use them, and a model that ignores it —
 * or a transcript written before the rule — still lands a green ✅ in the
 * middle of a table. An emoji is a colour photograph in a monochrome room: it
 * carries a vendor's gradient, its own shadow and a different metal from
 * everything around it, and it changes shape per platform.
 *
 * So a status emoji becomes a matte mark drawn from the theme's own semantic
 * ink, and a decorative one is dropped. The set is small on purpose — these
 * are the ones models actually reach for — and anything else is left exactly
 * as written, because silently eating an unknown character from someone's
 * answer is worse than showing it.
 */

type MarkKind = 'ok' | 'fail' | 'warn' | 'wait';

const STATUS: Record<string, MarkKind> = {
  '✅': 'ok', '✔': 'ok', '✔️': 'ok', '☑': 'ok', '☑️': 'ok', '🟢': 'ok',
  '❌': 'fail', '✖': 'fail', '✖️': 'fail', '❎': 'fail', '🔴': 'fail', '⛔': 'fail',
  '⚠': 'warn', '⚠️': 'warn', '🟡': 'warn', '🟠': 'warn',
  '⏳': 'wait', '⌛': 'wait', '🔄': 'wait', '🕐': 'wait',
};

/** Decorative emoji a model sprinkles for tone. They say nothing; they go. */
const DECORATIVE = new Set([
  '🎉', '🚀', '✨', '🔥', '💡', '📝', '📌', '👍', '🙌', '💪', '🎯', '🧠',
  '👀', '🤖', '📦', '🔧', '🛠', '🛠️', '⭐', '🌟', '💯', '❤️', '🤔', '😊', '🙂',
]);

/** Every character the splitter recognises, longest first so `✔️` beats `✔`. */
const RECOGNISED = [...Object.keys(STATUS), ...DECORATIVE].sort((a, b) => b.length - a.length);

const SPLIT_RE = new RegExp(
  `(${RECOGNISED.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`,
  'g'
);

/**
 * The marks themselves — one stroke weight, one grid, matte fills from the
 * theme's semantic tokens. They sit on the text baseline like a letter, not
 * like an image dropped into a sentence.
 */
function Mark({ kind }: { kind: MarkKind }) {
  const label: Record<MarkKind, string> = {
    ok: 'ok',
    fail: 'failed',
    warn: 'warning',
    wait: 'in progress',
  };
  return (
    <span className={`vlm-md-mark is-${kind}`} role="img" aria-label={label[kind]}>
      <svg viewBox="0 0 16 16" width="13" height="13" fill="none" aria-hidden>
        <circle cx="8" cy="8" r="7" className="vlm-md-mark-disc" />
        {kind === 'ok' && (
          <path d="M4.8 8.3 7 10.4l4.2-4.6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        )}
        {kind === 'fail' && (
          <path d="M5.6 5.6l4.8 4.8M10.4 5.6l-4.8 4.8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        )}
        {kind === 'warn' && (
          <path d="M8 4.6v4.2M8 11.2v.1" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        )}
        {kind === 'wait' && (
          <path d="M8 4.4v3.8l2.4 1.4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        )}
      </svg>
    </span>
  );
}

/**
 * Walk a markdown component's children and swap what we recognise.
 *
 * Only strings are touched. Element children are walked one level through
 * their own `children` prop, which covers the shapes that actually occur —
 * `**bold ✅**`, a link, a cell with inline code beside a mark — without
 * trying to rewrite arbitrary component trees.
 */
export function withMarks(children: ReactNode): ReactNode {
  return Children.map(children, (child) => {
    if (typeof child === 'string') return splitString(child);
    if (isValidElement<{ children?: ReactNode }>(child) && child.props.children !== undefined) {
      // A code element's content is literal: an emoji inside a fence or inline
      // code was written as data and stays as data.
      if (child.type === 'code' || child.type === 'pre') return child;
      return { ...child, props: { ...child.props, children: withMarks(child.props.children) } };
    }
    return child;
  });
}

function splitString(text: string): ReactNode {
  if (!SPLIT_RE.test(text)) return text;
  SPLIT_RE.lastIndex = 0;
  const parts = text.split(SPLIT_RE);
  const out: ReactNode[] = [];
  parts.forEach((part, i) => {
    if (!part) return;
    const kind = STATUS[part];
    if (kind) {
      out.push(<Mark key={i} kind={kind} />);
      return;
    }
    if (DECORATIVE.has(part)) return;
    out.push(part);
  });
  // Two marks in a row would otherwise touch; the gap belongs to the mark, so
  // it is set in CSS rather than by inserting spaces into someone's sentence.
  return out;
}
