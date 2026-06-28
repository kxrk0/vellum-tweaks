/**
 * mention-expander — turns inline `@<path>` tokens in the user
 * message into actual file attachments by reading them from the
 * workspace (gitignore + `.vellumignore` cascade is enforced by
 * `WorkspaceService.readFile`). Unresolvable tokens are left as
 * plain text so the agent can ignore them.
 *
 * Result format:
 *
 *   [Attached files]
 *   --- src/foo.ts ---
 *   ...content...
 *   --- end src/foo.ts ---
 *
 *   [Message]
 *   the original prompt text
 *
 * Keeps the prompt readable for the model and matches the desktop
 * app's "attachment + question" preamble pattern.
 */

interface WorkspaceLike {
  readFile(relPath: string): Promise<string>;
  resolvePath(relOrAbs: string): string;
}

const MENTION_RE = /@([\w./\-]+)/g;
const MAX_BYTES_PER_FILE = 64 * 1024;

export interface ExpandResult {
  /** The message body to send to the agent (preamble + original text). */
  payload: string;
  /** Tokens that resolvePath rejected — likely traversal attempts. */
  traversalRejections: string[];
}

export async function expandMentions(
  text: string,
  workspace: WorkspaceLike
): Promise<ExpandResult> {
  const matches = [...text.matchAll(MENTION_RE)];
  if (matches.length === 0) return { payload: text, traversalRejections: [] };

  const blocks: string[] = [];
  const seen = new Set<string>();
  const traversalRejections: string[] = [];

  for (const m of matches) {
    const candidate = m[1];
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);

    // First-pass: detect traversal explicitly via resolvePath rejection.
    try {
      workspace.resolvePath(candidate);
    } catch (err) {
      const msg = (err as Error).message ?? '';
      // resolvePath throws with "outside workspace" / "escape" / "traversal"
      // when the path escapes the root.
      if (/traversal|outside|escape/i.test(msg)) {
        traversalRejections.push(candidate);
      }
      continue; // Skip the file — leave the token inline.
    }

    try {
      const raw = await workspace.readFile(candidate);
      const content =
        raw.length > MAX_BYTES_PER_FILE
          ? raw.slice(0, MAX_BYTES_PER_FILE) + `\n…(${raw.length - MAX_BYTES_PER_FILE} bytes truncated)`
          : raw;
      blocks.push(`--- ${candidate} ---\n${content}\n--- end ${candidate} ---`);
    } catch {
      // File missing / read error — skip silently. Token stays inline.
    }
  }

  if (blocks.length === 0) return { payload: text, traversalRejections };
  return {
    payload: `[Attached files]\n${blocks.join('\n\n')}\n\n[Message]\n${text}`,
    traversalRejections,
  };
}
