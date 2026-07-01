/**
 * Of the `candidates` hashes (referenced by snapshots being deleted), return
 * those that NO `remainingManifests` entry references — i.e. the content-
 * addressed blobs now safe to delete. Pure set logic, isolated from SQLite/fs
 * so it's unit-testable without the native better-sqlite3 binding.
 */
export function orphanedHashes(
  candidates: Set<string>,
  remainingManifests: Iterable<Record<string, string>>
): string[] {
  if (candidates.size === 0) return [];
  const referenced = new Set<string>();
  for (const manifest of remainingManifests) {
    for (const h of Object.values(manifest)) {
      if (candidates.has(h)) referenced.add(h);
    }
    if (referenced.size === candidates.size) break; // every candidate survives
  }
  return [...candidates].filter((h) => !referenced.has(h));
}
