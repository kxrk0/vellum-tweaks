/**
 * HubProjectDNA — compact Project-DNA card grid for the Hub welcome state.
 *
 * Three states:
 *   1. No active workspace → renders nothing (DNA needs a workspaceRoot).
 *   2. Workspace attached, no DNA scan yet → "Run first scan" CTA.
 *   3. DNA present → 6 small cards (Stack, Style, Tests, Naming, Deploy,
 *      Activity). Clicking any card opens Settings → DNA tab for deep edit.
 *
 * The full edit surface still lives in Settings → DNA. This panel is the
 * read-mostly Hub surface that makes the agent's project context legible
 * at a glance and gives the user a one-click rescan.
 */

import { useEffect, useState, useCallback } from 'react';
import { Dna, RefreshCw, Layers, Type, FlaskConical, Hash, Rocket, GitCommit } from 'lucide-react';
import type { ProjectDNA } from '@shared/types';
import { useChat } from '@/stores/chat';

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

function openDNASettings(): void {
  window.dispatchEvent(new CustomEvent('vlm:open-settings', { detail: { tab: 'dna' } }));
}

function DNACardItem({
  icon: Icon,
  label,
  lines,
}: {
  icon: React.ElementType;
  label: string;
  lines: string[];
}) {
  return (
    <button
      type="button"
      onClick={openDNASettings}
      className="vlm-hub-dna-card"
      title={`${label} — click to edit`}
    >
      <div className="vlm-hub-dna-card-head">
        <Icon className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
        <span className="vlm-hub-dna-card-label">{label}</span>
      </div>
      <div className="vlm-hub-dna-card-body">
        {lines.map((line, i) => (
          <p key={i} className="vlm-hub-dna-card-line">{line}</p>
        ))}
      </div>
    </button>
  );
}

export function HubProjectDNA() {
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const [dna, setDna] = useState<ProjectDNA | null>(null);
  const [scanning, setScanning] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const api = window.api?.dna;
    if (!api) { setLoaded(true); return; }

    api.get().then((d) => { setDna(d); setLoaded(true); }).catch(() => setLoaded(true));

    const unsub = api.onChanged((d) => {
      setDna(d);
      setScanning(false);
    });
    return unsub;
  }, [workspaceRoot]);

  const handleRescan = useCallback(() => {
    const api = window.api?.dna;
    if (!api) return;
    setScanning(true);
    void api.run();
  }, []);

  // Without a workspace, DNA has no anchor.
  if (!workspaceRoot) return null;

  if (!loaded) return null;

  // Workspace attached, but no scan yet.
  if (!dna) {
    return (
      <section className="vlm-hub-dna-shell">
        <div className="vlm-hub-dna-empty">
          <Dna className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          <span className="vlm-hub-dna-empty-text">
            No project DNA yet — let Vellum fingerprint this workspace.
          </span>
          <button
            type="button"
            onClick={handleRescan}
            disabled={scanning}
            className="vlm-hub-dna-cta"
          >
            {scanning
              ? <><RefreshCw className="h-3 w-3 animate-spin" /> Scanning…</>
              : <><Dna className="h-3 w-3" /> Run first scan</>
            }
          </button>
        </div>
      </section>
    );
  }

  // Card content — pick the 2 most legible lines per dimension.
  const stackLines = [
    [dna.stack.primaryLanguage, dna.stack.framework].filter(Boolean).join(' · ') || 'unknown',
    [dna.stack.buildTool, dna.stack.packageManager].filter(Boolean).join(' · ') || dna.stack.packageManager,
  ];
  const styleLines = [
    `${dna.style.indent} · ${dna.style.quotes}`,
    `${dna.style.semicolons === 'never' ? 'no semi' : dna.style.semicolons} · ${dna.style.lineLength}w`,
  ];
  const testsLines = [
    dna.tests.framework === 'none' ? 'no test runner' : dna.tests.framework,
    dna.tests.location,
  ];
  const namingLines = [
    `${dna.naming.files} files`,
    `${dna.naming.components} components`,
  ];
  const deployFlags = [
    dna.deploy.hasGitHubActions && 'GitHub Actions',
    dna.deploy.hasDockerfile && 'Docker',
    dna.deploy.hasVercel && 'Vercel',
    dna.deploy.hasNetlify && 'Netlify',
  ].filter(Boolean) as string[];
  const deployLines = deployFlags.length > 0
    ? [deployFlags[0]!, deployFlags.slice(1).join(' · ') || '—']
    : ['no CI/CD detected', '—'];
  const activityLines = [
    `${dna.recentPatterns.featCommitsCount} feat · ${dna.recentPatterns.fixCommitsCount} fix`,
    `${dna.recentPatterns.topFiles.length} hotspot${dna.recentPatterns.topFiles.length === 1 ? '' : 's'}`,
  ];

  return (
    <section className="vlm-hub-dna-shell">
      <header className="vlm-hub-dna-header">
        <Dna className="h-3 w-3 text-[var(--text-muted)]" />
        <span className="vlm-hub-dna-title">Project DNA</span>
        <span className="vlm-hub-dna-time">scanned {relativeTime(dna.scannedAt)}</span>
        <div className="flex-1" />
        <button
          type="button"
          onClick={handleRescan}
          disabled={scanning}
          className="vlm-hub-dna-rescan"
          title="Re-scan project DNA"
        >
          <RefreshCw className={`h-3 w-3 ${scanning ? 'animate-spin' : ''}`} />
          {scanning ? 'Scanning…' : 'Re-scan'}
        </button>
      </header>
      <div className="vlm-hub-dna-grid">
        <DNACardItem icon={Layers}      label="Stack"    lines={stackLines} />
        <DNACardItem icon={Type}        label="Style"    lines={styleLines} />
        <DNACardItem icon={FlaskConical} label="Tests"    lines={testsLines} />
        <DNACardItem icon={Hash}        label="Naming"   lines={namingLines} />
        <DNACardItem icon={Rocket}      label="Deploy"   lines={deployLines} />
        <DNACardItem icon={GitCommit}   label="Activity" lines={activityLines} />
      </div>
    </section>
  );
}
