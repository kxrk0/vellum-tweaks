import * as fs from 'node:fs';
import * as path from 'node:path';
import { app } from 'electron';
import type { ChangelogPayload } from '@shared/types';
import { loadAppSettingsSync, saveAppSettings } from '../settings/app-settings';

/**
 * Post-update changelog source.
 *
 * CHANGELOG.md ships beside the app (extraResources in production, repo root
 * in dev). Sections are `## <version>` headings; the body up to the next
 * heading is that version's notes. We surface the section matching the running
 * version — falling back to the newest section when the running version is the
 * dev/Electron version that won't appear in the file.
 */

function candidatePaths(): string[] {
  const paths: string[] = [];
  if (app.isPackaged) {
    paths.push(path.join(process.resourcesPath, 'CHANGELOG.md'));
  }
  const appPath = app.getAppPath();
  paths.push(path.join(appPath, 'CHANGELOG.md'));
  paths.push(path.join(appPath, '..', 'CHANGELOG.md'));
  paths.push(path.join(process.cwd(), 'CHANGELOG.md'));
  return paths;
}

function readChangelogFile(): string | null {
  for (const p of candidatePaths()) {
    try {
      return fs.readFileSync(p, 'utf-8');
    } catch {
      /* try next candidate */
    }
  }
  return null;
}

interface Section {
  version: string;
  notes: string;
}

const HEADING = /^##\s+\[?v?([0-9][0-9A-Za-z.\-+]*)\]?/;

function parseSections(raw: string): Section[] {
  const lines = raw.split(/\r?\n/);
  const sections: Section[] = [];
  let current: Section | null = null;
  for (const line of lines) {
    const m = HEADING.exec(line);
    if (m && m[1]) {
      if (current) sections.push(current);
      current = { version: m[1], notes: '' };
      continue;
    }
    if (current) current.notes += line + '\n';
  }
  if (current) sections.push(current);
  return sections.map((s) => ({ version: s.version, notes: s.notes.trim() }));
}

/**
 * Resolve the notes to show for the running version and decide whether the
 * post-update screen should appear.
 *
 * shouldShow is true only when a previous version was recorded AND it differs
 * from the running version — i.e. an actual update happened. First-ever launch
 * silently records the version and shows nothing.
 */
export function getChangelogPayload(): ChangelogPayload {
  const version = app.getVersion();
  const raw = readChangelogFile();
  const sections = raw ? parseSections(raw) : [];

  const exact = sections.find((s) => s.version === version);
  const chosen = exact ?? sections[0] ?? null;

  const settings = loadAppSettingsSync();
  const lastSeen = settings.lastSeenVersion ?? null;

  const shouldShow =
    lastSeen !== null && lastSeen !== version && chosen !== null && chosen.notes.length > 0;

  return {
    version: chosen?.version ?? version,
    notes: chosen?.notes ?? '',
    shouldShow,
  };
}

/** Record the running version as seen so the changelog won't resurface. */
export function markChangelogSeen(): void {
  saveAppSettings({ lastSeenVersion: app.getVersion() });
}

/**
 * On boot, seed lastSeenVersion on first-ever launch so the changelog only
 * appears after a genuine update, never on the very first install.
 */
export function seedFirstRunVersion(): void {
  const settings = loadAppSettingsSync();
  if (settings.lastSeenVersion == null) {
    saveAppSettings({ lastSeenVersion: app.getVersion() });
  }
}
