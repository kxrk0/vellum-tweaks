import { anchorLabel } from './diff-anchor';
import type { DiffNote } from '../components/chat/GitDiffText';

/**
 * Turn a set of line-anchored review notes into the message the agent gets.
 *
 * Ordering is by file then line so the agent reads a review, not a pile of
 * clicks; each note carries the line it addresses verbatim, because the agent
 * may have kept working and the line numbers can already have moved.
 */
export function buildReviewMessage(notes: readonly DiffNote[]): string {
  if (notes.length === 0) return '';
  const sorted = [...notes].sort((a, b) => {
    if (a.anchor.file !== b.anchor.file) return a.anchor.file < b.anchor.file ? -1 : 1;
    const al = a.anchor.newLine ?? a.anchor.oldLine ?? 0;
    const bl = b.anchor.newLine ?? b.anchor.oldLine ?? 0;
    return al - bl;
  });
  const body = sorted
    .map((n, i) => {
      // Strip the diff marker so the quoted line reads as source, not as diff.
      const code = n.code.replace(/^[+\- ]/, '').trim();
      return `${i + 1}. ${anchorLabel(n.anchor)}\n   \`${code}\`\n   → ${n.text}`;
    })
    .join('\n\n');
  return `Review notes on your changes — address each one:\n\n${body}`;
}
