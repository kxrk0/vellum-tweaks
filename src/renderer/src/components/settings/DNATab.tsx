import { useEffect, useState } from 'react';
import {
  ChevronDown,
  Pencil,
  Check,
  X,
  RefreshCw,
  Dna
} from 'lucide-react';
import { cn } from '@/lib/cn';
import type { ProjectDNA } from '@shared/types';

/* ── Helpers ─────────────────────────────────────────────────────────────── */

function relativeTime(ms: number): string {
  const delta = Date.now() - ms;
  const s = Math.floor(delta / 1000);
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

/* ── Section heading (mirrors Settings.tsx SectionHeading) ─────────────── */

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline gap-3">
      <h2 className="vlm-mono-caps !text-text-tertiary">{children}</h2>
      <div className="h-px flex-1 bg-border-faint" />
    </div>
  );
}

/* ── Collapsible DNA card ─────────────────────────────────────────────────── */

interface DNACardProps {
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}

function DNACard({ title, defaultOpen = false, children }: DNACardProps) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className="vlm-dna-card">
      <button
        type="button"
        className="vlm-dna-card-header"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <span className="vlm-dna-card-title">{title}</span>
        <ChevronDown
          className={cn(
            'h-3.5 w-3.5 text-text-muted transition-transform duration-200',
            open && 'rotate-180'
          )}
        />
      </button>
      <div className={cn('vlm-cot-collapse', open && 'is-open')}>
        <div className="overflow-hidden">
          <div className="px-4 pb-4 pt-2">{children}</div>
        </div>
      </div>
    </div>
  );
}

/* ── Chip display (read mode) ─────────────────────────────────────────────── */

function Chip({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center rounded-md border border-border-faint bg-bg-overlay px-2 py-0.5 font-mono text-[10.5px] text-text-secondary">
      {label}
    </span>
  );
}

/* ── Field row: label + chips/value + optional edit ──────────────────────── */

interface FieldRowProps {
  label: string;
  value: string;
  onSave?: (v: string) => void;
}

function FieldRow({ label, value, onSave }: FieldRowProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  const commit = () => {
    onSave?.(draft.trim() || value);
    setEditing(false);
  };

  const cancel = () => {
    setDraft(value);
    setEditing(false);
  };

  return (
    <div className="group flex items-center gap-2 py-1.5">
      <span className="w-28 shrink-0 font-mono text-[10px] uppercase tracking-[0.14em] text-text-muted">
        {label}
      </span>
      {editing ? (
        <div className="flex flex-1 items-center gap-1.5">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') cancel();
            }}
            autoFocus
            className="h-6 flex-1 rounded border border-border-strong bg-bg-elevated px-2 font-mono text-[11.5px] text-text-primary outline-none"
          />
          <button
            type="button"
            onClick={commit}
            className="grid h-6 w-6 place-items-center rounded text-success hover:bg-bg-elevated"
          >
            <Check className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={cancel}
            className="grid h-6 w-6 place-items-center rounded text-text-muted hover:bg-bg-elevated"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      ) : (
        <div className="flex flex-1 items-center gap-1.5">
          <Chip label={value} />
          {onSave && (
            <button
              type="button"
              onClick={() => { setDraft(value); setEditing(true); }}
              className="opacity-0 transition-opacity group-hover:opacity-100 grid h-5 w-5 place-items-center rounded text-text-muted hover:bg-bg-elevated hover:text-text-primary"
            >
              <Pencil className="h-3 w-3" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/* ── Mini bar chart for top-touched files ─────────────────────────────────── */

interface TopFilesListProps {
  files: { path: string; commitCount: number }[];
}

function TopFilesList({ files }: TopFilesListProps) {
  if (files.length === 0) return (
    <p className="text-[11.5px] text-text-muted italic">No file activity data.</p>
  );
  const max = files[0]?.commitCount ?? 1;
  return (
    <div className="flex flex-col gap-1.5">
      {files.map(({ path: fp, commitCount }) => (
        <div key={fp} className="flex items-center gap-2">
          <span className="w-5 shrink-0 text-right font-mono text-[9.5px] text-text-muted">
            {commitCount}
          </span>
          <div className="relative h-4 flex-1 overflow-hidden rounded-sm bg-bg-elevated">
            <div
              className="absolute inset-y-0 left-0 rounded-sm bg-text-primary/15 transition-all duration-500"
              style={{ width: `${(commitCount / max) * 100}%` }}
            />
            <span className="relative truncate px-1.5 font-mono text-[10px] text-text-tertiary leading-4">
              {fp}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

/* ── Naming section ────────────────────────────────────────────────────────── */

interface NamingCardProps {
  naming: ProjectDNA['naming'];
  onSave: (patch: Partial<ProjectDNA['naming']>) => void;
}

function NamingCard({ naming, onSave }: NamingCardProps) {
  return (
    <DNACard title="Naming" defaultOpen>
      <div className="divide-y divide-border-faint">
        <FieldRow
          label="Files"
          value={naming.files}
          onSave={(v) => onSave({ files: v as ProjectDNA['naming']['files'] })}
        />
        <FieldRow
          label="Components"
          value={naming.components}
          onSave={(v) => onSave({ components: v as ProjectDNA['naming']['components'] })}
        />
        <FieldRow
          label="Variables"
          value={naming.variables}
          onSave={(v) => onSave({ variables: v as ProjectDNA['naming']['variables'] })}
        />
      </div>
    </DNACard>
  );
}

/* ── Style section ─────────────────────────────────────────────────────────── */

interface StyleCardProps {
  style: ProjectDNA['style'];
  onSave: (patch: Partial<ProjectDNA['style']>) => void;
}

function StyleCard({ style, onSave }: StyleCardProps) {
  return (
    <DNACard title="Style">
      <div className="divide-y divide-border-faint">
        <FieldRow label="Indent" value={style.indent} onSave={(v) => onSave({ indent: v as ProjectDNA['style']['indent'] })} />
        <FieldRow label="Quotes" value={style.quotes} onSave={(v) => onSave({ quotes: v as ProjectDNA['style']['quotes'] })} />
        <FieldRow label="Semicolons" value={style.semicolons} onSave={(v) => onSave({ semicolons: v as ProjectDNA['style']['semicolons'] })} />
        <FieldRow label="Line length" value={String(style.lineLength)} onSave={(v) => { const n = parseInt(v, 10); if (!isNaN(n)) onSave({ lineLength: n }); }} />
      </div>
    </DNACard>
  );
}

/* ── Tests section ─────────────────────────────────────────────────────────── */

interface TestsCardProps {
  tests: ProjectDNA['tests'];
  onSave: (patch: Partial<ProjectDNA['tests']>) => void;
}

function TestsCard({ tests, onSave }: TestsCardProps) {
  return (
    <DNACard title="Tests">
      <div className="divide-y divide-border-faint">
        <FieldRow label="Framework" value={tests.framework} onSave={(v) => onSave({ framework: v as ProjectDNA['tests']['framework'] })} />
        <FieldRow label="Location" value={tests.location} onSave={(v) => onSave({ location: v as ProjectDNA['tests']['location'] })} />
        <FieldRow label="Pattern" value={tests.pattern} onSave={(v) => onSave({ pattern: v })} />
      </div>
    </DNACard>
  );
}

/* ── Stack section ─────────────────────────────────────────────────────────── */

interface StackCardProps {
  stack: ProjectDNA['stack'];
  onSave: (patch: Partial<ProjectDNA['stack']>) => void;
}

function StackCard({ stack, onSave }: StackCardProps) {
  return (
    <DNACard title="Stack">
      <div className="vlm-dna-stack-grid">
        <FieldRow label="Language" value={stack.primaryLanguage} onSave={(v) => onSave({ primaryLanguage: v })} />
        <FieldRow label="Framework" value={stack.framework ?? 'none'} onSave={(v) => onSave({ framework: v === 'none' ? undefined : v })} />
        <FieldRow label="Build tool" value={stack.buildTool ?? 'none'} onSave={(v) => onSave({ buildTool: v === 'none' ? undefined : v })} />
        <FieldRow label="Package mgr" value={stack.packageManager} onSave={(v) => onSave({ packageManager: v as ProjectDNA['stack']['packageManager'] })} />
        <FieldRow label="Runtime" value={stack.runtime ?? 'node'} onSave={(v) => onSave({ runtime: v })} />
      </div>
    </DNACard>
  );
}

/* ── Deploy section ────────────────────────────────────────────────────────── */

interface DeployCardProps {
  deploy: ProjectDNA['deploy'];
}

function DeployCard({ deploy }: DeployCardProps) {
  const flags = [
    deploy.hasGitHubActions && 'GitHub Actions',
    deploy.hasDockerfile && 'Docker',
    deploy.hasVercel && 'Vercel',
    deploy.hasNetlify && 'Netlify'
  ].filter(Boolean) as string[];

  return (
    <DNACard title="Deploy">
      <div className="flex flex-col gap-2">
        {flags.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {flags.map((f) => <Chip key={f} label={f} />)}
          </div>
        ) : (
          <p className="text-[11.5px] text-text-muted italic">No deploy config detected.</p>
        )}
        {deploy.cisays.length > 0 && (
          <div className="mt-1 rounded-md border border-border-faint bg-bg-overlay p-2">
            {deploy.cisays.map((line, i) => (
              <p key={i} className="font-mono text-[10.5px] leading-relaxed text-text-tertiary">
                {line}
              </p>
            ))}
          </div>
        )}
      </div>
    </DNACard>
  );
}

/* ── Recent patterns section ───────────────────────────────────────────────── */

interface PatternsCardProps {
  patterns: ProjectDNA['recentPatterns'];
}

function PatternsCard({ patterns }: PatternsCardProps) {
  const counts = [
    { label: 'feat', value: patterns.featCommitsCount, color: 'bg-text-primary/20' },
    { label: 'fix', value: patterns.fixCommitsCount, color: 'bg-warning/25' },
    { label: 'refactor', value: patterns.refactorCommitsCount, color: 'bg-text-secondary/15' }
  ];
  const maxCount = Math.max(...counts.map((c) => c.value), 1);

  return (
    <DNACard title="Recent Patterns">
      <div className="flex flex-col gap-3">
        {/* Commit type counters */}
        <div className="flex gap-4">
          {counts.map(({ label, value, color }) => (
            <div key={label} className="flex flex-col items-center gap-0.5">
              <div className="relative h-16 w-8 overflow-hidden rounded-sm bg-bg-elevated">
                <div
                  className={cn('absolute bottom-0 left-0 right-0 rounded-sm transition-all duration-700', color)}
                  style={{ height: `${(value / maxCount) * 100}%` }}
                />
              </div>
              <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-text-muted">{label}</span>
              <span className="font-mono text-[11px] text-text-secondary">{value}</span>
            </div>
          ))}
        </div>

        {/* Top-touched files */}
        <div>
          <p className="mb-1.5 font-mono text-[9.5px] uppercase tracking-[0.14em] text-text-muted">
            Top touched files
          </p>
          <TopFilesList files={patterns.topFiles} />
        </div>
      </div>
    </DNACard>
  );
}

/* ── Empty state ───────────────────────────────────────────────────────────── */

function DNAEmptyState({ onRun, scanning }: { onRun: () => void; scanning: boolean }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-5">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-border bg-bg-elevated">
        <Dna className="h-6 w-6 text-text-muted" />
      </div>
      <div className="max-w-[280px] text-center">
        <p className="text-[13px] font-semibold text-text-primary">No DNA yet</p>
        <p className="mt-1 text-[12px] leading-relaxed text-text-tertiary">
          Run a scan to fingerprint this workspace — naming conventions, stack, test
          setup, and commit patterns.
        </p>
      </div>
      <button
        type="button"
        onClick={onRun}
        disabled={scanning}
        className="vlm-cta h-8 px-4 text-[12px]"
      >
        {scanning ? (
          <>
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            Scanning…
          </>
        ) : (
          <>
            <Dna className="h-3.5 w-3.5" />
            Run first scan
          </>
        )}
      </button>
    </div>
  );
}

/* ── Main export ───────────────────────────────────────────────────────────── */

export function DNATab() {
  const [dna, setDna] = useState<ProjectDNA | null>(null);
  const [scanning, setScanning] = useState(false);
  const [loaded, setLoaded] = useState(false);

  /* Load cached DNA on mount + subscribe to changes */
  useEffect(() => {
    const api = window.api?.dna;
    if (!api) { setLoaded(true); return; }

    api.get().then((d) => {
      setDna(d);
      setLoaded(true);
    }).catch(() => setLoaded(true));

    const unsub = api.onChanged((d) => {
      setDna(d);
      setScanning(false);
    });

    return unsub;
  }, []);

  const handleRun = () => {
    const api = window.api?.dna;
    if (!api) return;
    setScanning(true);
    void api.run();
  };

  const patchDna = async (patch: Partial<ProjectDNA>) => {
    if (!dna) return;
    const updated: ProjectDNA = { ...dna, ...patch };
    setDna(updated);
    await window.api?.dna?.save(updated);
  };

  if (!loaded) {
    return (
      <div className="flex h-full items-center justify-center">
        <span className="font-mono text-[11px] text-text-muted">Loading…</span>
      </div>
    );
  }

  if (!dna) {
    return (
      <DNAEmptyState onRun={handleRun} scanning={scanning} />
    );
  }

  return (
    <div className="vlm-dna-tab flex h-full flex-col overflow-hidden">
      {/* Header */}
      <div className="shrink-0 border-b border-border-faint px-5 py-4">
        <div className="flex items-center gap-3">
          <h2 className="vlm-mono-caps !text-text-secondary">DNA</h2>
          <span className="font-mono text-[10.5px] text-text-muted">
            scanned {relativeTime(dna.scannedAt)}
          </span>
          <div className="h-px flex-1 bg-border-faint" />
          <button
            type="button"
            onClick={handleRun}
            disabled={scanning}
            className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1 font-mono text-[10.5px] text-text-tertiary transition-colors hover:border-border-strong hover:text-text-primary disabled:opacity-50"
          >
            <RefreshCw className={cn('h-3 w-3', scanning && 'animate-spin')} />
            {scanning ? 'Scanning…' : 'Re-scan'}
          </button>
        </div>

        {/* Scan in-progress status row */}
        {scanning && (
          <div className="mt-3 flex items-center gap-2 rounded-md border border-border-faint bg-bg-elevated px-3 py-2">
            <RefreshCw className="h-3 w-3 animate-spin text-text-muted" />
            <span className="font-mono text-[10.5px] text-text-secondary">Analyzing project…</span>
          </div>
        )}
      </div>

      {/* Body — cards */}
      <div className="flex-1 overflow-y-auto px-5 py-4">
        <div className="mx-auto w-full max-w-[640px]">
          <SectionHeading>Workspace</SectionHeading>
          <div className="mb-4 flex flex-col gap-2">
            <NamingCard
              naming={dna.naming}
              onSave={(patch) => void patchDna({ naming: { ...dna.naming, ...patch } })}
            />
            <StyleCard
              style={dna.style}
              onSave={(patch) => void patchDna({ style: { ...dna.style, ...patch } })}
            />
            <TestsCard
              tests={dna.tests}
              onSave={(patch) => void patchDna({ tests: { ...dna.tests, ...patch } })}
            />
            <StackCard
              stack={dna.stack}
              onSave={(patch) => void patchDna({ stack: { ...dna.stack, ...patch } })}
            />
          </div>

          <SectionHeading>Infrastructure</SectionHeading>
          <div className="mb-4 flex flex-col gap-2">
            <DeployCard deploy={dna.deploy} />
          </div>

          <SectionHeading>Activity</SectionHeading>
          <div className="flex flex-col gap-2">
            <PatternsCard patterns={dna.recentPatterns} />
          </div>
        </div>
      </div>
    </div>
  );
}
