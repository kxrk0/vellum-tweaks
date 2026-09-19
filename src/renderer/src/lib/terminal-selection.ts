/**
 * What a terminal selection looks like once it is in the composer.
 *
 * Selecting an error and retyping it was the only way to ask about it — the
 * terminal's own right-click copies, and from there it was the clipboard and
 * a paste. The selection is already the question; this is the shape it
 * travels in.
 *
 * A fence and nothing else. The reader types their own sentence around it,
 * and a lead sentence written here would be one more thing to delete.
 */

/** Selections longer than this keep their TAIL. A terminal's meaning is at the
 *  end — the traceback's last frame, the summary line, the prompt that came
 *  back — and a head-first cut throws exactly that away. */
export const MAX_SELECTION_CHARS = 8000;

export function selectionToPrompt(raw: string): string | null {
  // xterm pads a block selection to the cell width, so the trailing spaces are
  // the terminal's, not the user's.
  const lines = raw.split('\n').map((l) => l.replace(/[ \t\u00a0]+$/, ''));
  while (lines.length > 0 && lines[0]!.trim() === '') lines.shift();
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === '') lines.pop();
  let text = lines.join('\n');
  if (text.trim() === '') return null;

  if (text.length > MAX_SELECTION_CHARS) {
    const kept = text.slice(text.length - MAX_SELECTION_CHARS);
    // Start on a line boundary so the first line is not half a line.
    const nl = kept.indexOf('\n');
    const body = nl === -1 ? kept : kept.slice(nl + 1);
    const dropped = text.slice(0, text.length - body.length).split('\n').length - 1;
    text = `[${dropped} earlier line${dropped === 1 ? '' : 's'} not included]\n${body}`;
  }

  // A fence inside the selection would end ours early.
  const fence = text.includes('```') ? '````' : '```';
  return `${fence}sh\n${text}\n${fence}`;
}

/**
 * Which text "Send to chat" means.
 *
 * The button already existed and always meant the same thing — the last
 * completed command, else the visible tail. A selection has to outrank both:
 * a reader who has just dragged over four lines of a traceback is pointing at
 * them, and answering with the last command instead is answering a question
 * nobody asked.
 *
 * `fromSelection` is what the caller frames the text with. A selection is the
 * reader's own choice and travels as a bare fence appended to whatever they
 * were already typing; the recent-output fallback is a request with no words
 * yet, so it keeps its lead sentence and replaces the draft.
 */
export interface TerminalChatSource {
  text: string;
  fromSelection: boolean;
}

export function terminalChatSource(
  selection: string,
  lastCommand: string | null,
  tail: string
): TerminalChatSource | null {
  const picked = selectionToPrompt(selection);
  if (picked) return { text: picked, fromSelection: true };
  const fallback = lastCommand ?? tail;
  if (!fallback.trim()) return null;
  return { text: fallback, fromSelection: false };
}
