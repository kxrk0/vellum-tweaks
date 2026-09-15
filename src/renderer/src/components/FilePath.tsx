import type { ReactElement } from 'react';

/**
 * A path, drawn so the filename is the part that survives.
 *
 * It replaces a CSS `direction: rtl` trick that had been printing paths
 * WRONG. In an RTL paragraph the Unicode bidi algorithm (UAX #9) gives the
 * neutral characters at the two ends — `.` `/` `-` — the paragraph's
 * direction, so they swap ends: `.vellum/brain/` rendered as
 * `/vellum/brain.`, and the panel was naming a file that does not exist
 * (user screenshot 2026-09-15). Every dotfile in the app was affected —
 * `.gitignore`, `.env`, `.vellum/…` — and every collapsed untracked
 * directory, which is exactly where a trailing slash lives.
 *
 * The layout says what the trick was borrowing from a text-direction side
 * effect: the directory shrinks and takes the ellipsis, the filename does not
 * shrink until the directory has nothing left to give. The directory also
 * reads one ink quieter, because it is the half you skim.
 */

/** Split on the LAST separator, with a trailing slash belonging to the name:
 *  git reports a collapsed untracked directory as `src/generated/`, and its
 *  name is `generated/` — not the empty string after the slash. */
export function splitPath(path: string): { dir: string; base: string } {
  const body = path.endsWith('/') ? path.slice(0, -1) : path;
  const cut = body.lastIndexOf('/');
  if (cut < 0) return { dir: '', base: path };
  return { dir: path.slice(0, cut + 1), base: path.slice(cut + 1) };
}

export function FilePath({
  path,
  className,
}: {
  path: string;
  className?: string;
}): ReactElement {
  const { dir, base } = splitPath(path);
  return (
    // The title carries the whole path: the row can be narrower than any
    // useful truncation, and a path that has been cut has to be readable
    // somewhere.
    <span className={`vlm-path ${className ?? ''}`} title={path}>
      {dir && <span className="vlm-path-dir">{dir}</span>}
      <span className="vlm-path-base">{base}</span>
    </span>
  );
}
