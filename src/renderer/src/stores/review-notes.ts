import { create } from 'zustand';

/**
 * Notes the user leaves on lines of the Changes panel's diff, collected until
 * they are sent to the agent as one review.
 *
 * Kept out of the panel's component state because a folded file and a
 * switched rail tab both unmount what drew the line, and a note written
 * before either is still meant. It describes the BOUND FOLDER, so
 * `useChat.setWorkspaceRoot` clears it with the other folder-scoped stores.
 */

/**
 * Which diff a note was written on. The Changes panel's working tree is one;
 * each fleet task's branch is another (`task:<id>`), so a note on a task's
 * diff never lands in the panel's review, and the other way round.
 */
export const CHANGES_SCOPE = 'changes';
export const taskScope = (taskId: string): string => `task:${taskId}`;

export interface ReviewNote {
  scope: string;
  path: string;
  /** Where the line is cited: its line in the file now, or — for a removed
   *  line — where it was. */
  line: number;
  removed: boolean;
  /** The line itself, so the agent can find it even if the number moved
   *  before it reads the file. */
  code: string;
  text: string;
}

export const noteKey = (n: Pick<ReviewNote, 'scope' | 'path' | 'line' | 'removed'>): string =>
  `${n.scope}|${n.path}:${n.removed ? '-' : '+'}${n.line}`;

/** The notes written on one diff. */
export const notesIn = (notes: Record<string, ReviewNote>, scope: string): ReviewNote[] =>
  Object.values(notes).filter((n) => n.scope === scope);

interface ReviewNotesState {
  notes: Record<string, ReviewNote>;
  /** Writes the note, or removes it when the text is blank. */
  setNote: (note: ReviewNote) => void;
  removeNote: (key: string) => void;
  /** Drops the notes of one diff. */
  clear: (scope: string) => void;
  clearForWorkspaceChange: () => void;
}

export const useReviewNotes = create<ReviewNotesState>((set) => ({
  notes: {},
  setNote: (note) =>
    set((s) => {
      const key = noteKey(note);
      const rest = { ...s.notes };
      delete rest[key];
      return { notes: note.text.trim() ? { ...rest, [key]: { ...note, text: note.text.trim() } } : rest };
    }),
  removeNote: (key) =>
    set((s) => {
      const rest = { ...s.notes };
      delete rest[key];
      return { notes: rest };
    }),
  clear: (scope) =>
    set((s) => ({
      notes: Object.fromEntries(Object.entries(s.notes).filter(([, n]) => n.scope !== scope)),
    })),
  clearForWorkspaceChange: () => set({ notes: {} }),
}));

/** Longest stretch of a line quoted back to the agent. */
const QUOTE_CAP = 120;

/**
 * The message the agent gets: one line per note, in file and line order,
 * cited `path:line` with the line quoted, then the note. It says what to do
 * with them, because a list of remarks is otherwise read as information.
 */
export function buildReviewNotesMessage(notes: readonly ReviewNote[], subject = 'the uncommitted changes'): string {
  const sorted = [...notes].sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
  const rows = sorted.map((n) => {
    const code = n.code.slice(1).trim();
    const quoted = code.length > QUOTE_CAP ? `${code.slice(0, QUOTE_CAP)}…` : code;
    const where = n.removed ? `${n.path}:${n.line} (removed line)` : `${n.path}:${n.line}`;
    return `- ${where}${quoted ? ` \`${quoted}\`` : ''}: ${n.text}`;
  });
  return [
    `Review notes on ${subject}. Address each one; read the file before you change it, and say which notes you did not act on and why.`,
    '',
    ...rows,
  ].join('\n');
}
