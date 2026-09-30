import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Automation, AutomationErrorKind } from '@shared/types';

/**
 * The user's automations, per workspace root, in userData.
 *
 * Not in the repository, on purpose: a `.vellum/` file that started agent
 * runs on its own the moment a folder was opened would be remote code
 * execution by clone. An automation is something the user set up in this app
 * for their own checkout, like a chat.
 *
 * Runs are kept beside the definitions — when, which task, why it could not
 * start — because a scheduled job nobody can see the last result of is one
 * nobody trusts. Written atomically (temp file, then rename), so a crash
 * mid-write leaves the previous file, not half of one.
 */

export interface AutomationRun {
  at: number;
  taskId?: string;
  error?: string;
  /** What kind of failure `error` is, for the interface to word; the English stays for the log. */
  errorKind?: AutomationErrorKind;
}

interface AutomationFile {
  version: 1;
  byWorkspace: Record<string, Automation[]>;
  runs: Record<string, AutomationRun>;
  /** Per PR automation, per pull request: the signal key last handled, so
   *  a red run or a review is acted on once — across restarts too. */
  prSeen?: Record<string, Record<string, string>>;
}

const EMPTY: AutomationFile = { version: 1, byWorkspace: {}, runs: {}, prSeen: {} };

export class AutomationStore {
  private data: AutomationFile = structuredClone(EMPTY);
  /** Why the file on disk could not be read — shown, not swallowed. Null
   *  for a file that is simply not there yet. */
  readonly loadFailure: string | null;

  constructor(private readonly file: string) {
    this.loadFailure = this.load();
  }

  private load(): string | null {
    let text: string;
    try {
      text = fs.readFileSync(this.file, 'utf8');
    } catch (err) {
      return (err as NodeJS.ErrnoException).code === 'ENOENT' ? null : `could not read ${this.file}: ${(err as Error).message}`;
    }
    try {
      const parsed = JSON.parse(text) as Partial<AutomationFile>;
      if (!parsed || typeof parsed !== 'object' || typeof parsed.byWorkspace !== 'object' || parsed.byWorkspace === null) {
        return `${this.file} is not an automations file`;
      }
      // A hand-edited entry without `armedAt` would schedule from NaN and
      // never run; its creation is the honest anchor.
      const byWorkspace: Record<string, Automation[]> = {};
      for (const [root, list] of Object.entries(parsed.byWorkspace)) {
        byWorkspace[root] = (Array.isArray(list) ? list : []).map((a) => ({
          ...a,
          armedAt: typeof a.armedAt === 'number' ? a.armedAt : a.createdAt,
        }));
      }
      this.data = { version: 1, byWorkspace, runs: parsed.runs ?? {}, prSeen: parsed.prSeen ?? {} };
      return null;
    } catch (err) {
      return `${this.file} is not valid JSON: ${(err as Error).message}`;
    }
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  forRoot(root: string): Automation[] {
    return [...(this.data.byWorkspace[root] ?? [])];
  }

  find(root: string, id: string): Automation | undefined {
    return this.data.byWorkspace[root]?.find((a) => a.id === id);
  }

  upsert(root: string, a: Automation): void {
    const list = this.data.byWorkspace[root] ?? [];
    const at = list.findIndex((x) => x.id === a.id);
    if (at === -1) list.push(a);
    else list[at] = a;
    this.data.byWorkspace[root] = list;
    this.save();
  }

  remove(root: string, id: string): boolean {
    const list = this.data.byWorkspace[root] ?? [];
    const next = list.filter((a) => a.id !== id);
    if (next.length === list.length) return false;
    this.data.byWorkspace[root] = next;
    delete this.data.runs[id];
    delete this.data.prSeen?.[id];
    this.save();
    return true;
  }

  runOf(id: string): AutomationRun | undefined {
    return this.data.runs[id];
  }

  /** The signal key this automation last handled on pull request `n`. */
  prSeenOf(id: string, n: number): string | undefined {
    return this.data.prSeen?.[id]?.[String(n)];
  }

  markPrSeen(id: string, n: number, key: string): void {
    const seen = (this.data.prSeen ??= {});
    (seen[id] ??= {})[String(n)] = key;
    this.save();
  }

  recordRun(id: string, run: AutomationRun): void {
    this.data.runs[id] = run;
    this.save();
  }
}
