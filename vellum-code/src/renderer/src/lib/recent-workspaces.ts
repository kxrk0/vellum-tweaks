const STORAGE_KEY = 'vellum.recentWorkspaces';
const MAX_ENTRIES = 8;

export interface RecentWorkspace {
  path: string;
  lastOpenedAt: number;
}

export function getRecentWorkspaces(): RecentWorkspace[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (e): e is RecentWorkspace =>
        typeof e === 'object' &&
        e !== null &&
        typeof (e as Record<string, unknown>).path === 'string' &&
        typeof (e as Record<string, unknown>).lastOpenedAt === 'number'
    );
  } catch {
    return [];
  }
}

export function pushRecentWorkspace(path: string): void {
  const existing = getRecentWorkspaces().filter((e) => e.path !== path);
  const updated: RecentWorkspace[] = [
    { path, lastOpenedAt: Date.now() },
    ...existing
  ].slice(0, MAX_ENTRIES);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
}

export function removeRecentWorkspace(path: string): void {
  const updated = getRecentWorkspaces().filter((e) => e.path !== path);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
}
