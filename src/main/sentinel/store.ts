import * as fs from 'node:fs';
import * as path from 'node:path';
import type { SentinelConfig, SentinelPatrol, SentinelProposal, SentinelSource } from '@shared/types';

/**
 * The sentinel's memory, per workspace root, in userData — not in the
 * repository, for the reason automations are not: a file in a clone that
 * started agent runs on open would be code execution by `git clone`.
 *
 * Proposals are kept after they settle, because what the user did with them
 * IS what the sentinel learns from; the oldest are dropped past
 * MAX_KEPT_PROPOSALS. Written atomically (temp file, then rename).
 */

export const MAX_KEPT_PROPOSALS = 80;

export interface SentinelRecord {
  config: SentinelConfig | null;
  proposals: SentinelProposal[];
  lastPatrol: SentinelPatrol | null;
  /** When the model was last asked, and what it saw then. */
  lastAskedAt?: number;
  /** Every model call in the last week, for the report card. */
  askedAt?: number[];
  digest?: string;
  /** What the last answered patrol said about where the project stands. */
  progress?: { text: string; at: number };
  unmutedAt: Partial<Record<SentinelSource, number>>;
  /** The owner asked it to rest until then. */
  restUntil?: number;
}

interface SentinelFile {
  version: 1;
  byWorkspace: Record<string, SentinelRecord>;
}

const emptyRecord = (): SentinelRecord => ({ config: null, proposals: [], lastPatrol: null, unmutedAt: {} });

export class SentinelStore {
  private data: SentinelFile = { version: 1, byWorkspace: {} };
  /** Why the file on disk could not be read; null for one not written yet. */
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
      const parsed = JSON.parse(text) as Partial<SentinelFile>;
      if (!parsed || typeof parsed.byWorkspace !== 'object' || parsed.byWorkspace === null) return `${this.file} is not a sentinel file`;
      const byWorkspace: Record<string, SentinelRecord> = {};
      for (const [root, rec] of Object.entries(parsed.byWorkspace)) {
        byWorkspace[root] = {
          ...emptyRecord(),
          ...rec,
          proposals: Array.isArray(rec?.proposals) ? rec.proposals : [],
          unmutedAt: rec?.unmutedAt ?? {},
        };
      }
      this.data = { version: 1, byWorkspace };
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

  get(root: string): SentinelRecord {
    return structuredClone(this.data.byWorkspace[root] ?? emptyRecord());
  }

  /** Change one root's record; the change is on disk when this returns. */
  update(root: string, change: (rec: SentinelRecord) => void): SentinelRecord {
    const rec = this.data.byWorkspace[root] ?? emptyRecord();
    change(rec);
    if (rec.proposals.length > MAX_KEPT_PROPOSALS) {
      // Drop the oldest SETTLED ones; a proposal still waiting or running is never forgotten.
      const settled = rec.proposals
        .filter((p) => p.state === 'dismissed' || p.outcome)
        .sort((a, b) => (a.settledAt ?? a.createdAt) - (b.settledAt ?? b.createdAt));
      const drop = new Set(settled.slice(0, rec.proposals.length - MAX_KEPT_PROPOSALS).map((p) => p.id));
      rec.proposals = rec.proposals.filter((p) => !drop.has(p.id));
    }
    this.data.byWorkspace[root] = rec;
    this.save();
    return structuredClone(rec);
  }
}
