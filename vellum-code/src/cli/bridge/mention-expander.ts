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

export async function expandMentions(
  text: string,
  workspace: WorkspaceLike
): Promise<string> {
  const matches = [...text.matchAll(MENTION_RE)];
  if (matches.length === 0) return text;

  const blocks: string[] = [];
  const seen = new Set<string>();

  for (const m of matches) {
    const candidate = m[1];
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);

    try {
      // resolvePath rejects traversal — invalid paths throw and skip.
      workspace.resolvePath(candidate);
      const raw = await workspace.readFile(candidate);
      const content =
        raw.length > MAX_BYTES_PER_FILE
          ? raw.slice(0, MAX_BYTES_PER_FILE) + `\n…(${raw.length - MAX_BYTES_PER_FILE} bytes truncated)`
          : raw;
      blocks.push(`--- ${candidate} ---\n${content}\n--- end ${candidate} ---`);
    } catch {
      // Skip — token stays inline in the message body.
    }
  }

  if (blocks.length === 0) return text;
  return `[Attached files]\n${blocks.join('\n\n')}\n\n[Message]\n${text}`;
}
