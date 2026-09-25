import { useMemo } from 'react';
import { host } from '@/lib/host';
import { useChat } from '@/stores/chat';
import { peekFile } from '@/lib/file-peek';
import { iconForFile } from '@/lib/file-icon';
import { startPrFix } from '@/lib/pr-fix';
import { pluralKey, useT } from '@/i18n';
import {
  buildFindingsFixMessage,
  findingsPullRequest,
  parseFindings,
  type FindingRow,
  type FindingSeverity,
} from '@/lib/review-findings';

type Finding = Extract<FindingRow, { kind: 'finding' }>;

const SEVERITY_KEY: Record<FindingSeverity, 'findings.blocker' | 'findings.major' | 'findings.minor'> = {
  blocker: 'findings.blocker',
  major: 'findings.major',
  minor: 'findings.minor',
};

/**
 * A review's findings, as rows the reader can act on.
 *
 * The block a review closes with (```findings, see `lib/review-findings.ts`)
 * arrives as text the reader would otherwise copy by hand: a path to open, a
 * finding to hand back. Each row opens its file at the line, and a local
 * review's rows each carry Fix; the head fixes every blocker and major at
 * once. A pull request's findings are fixed in a worktree on its head, never
 * in this checkout, so that card offers `/fix-pr` instead of per-row fixes.
 */
export function FindingsCard({ source, meta }: { source: string; meta: string }) {
  const tt = useT();
  const rows = useMemo(() => parseFindings(source), [source]);
  const findings = rows.filter((r): r is Finding => r.kind === 'finding');
  const serious = findings.filter((f) => f.severity !== 'minor');
  const pr = findingsPullRequest(meta);
  const busy = useChat((s) => s.busy);

  const fix = (list: Finding[]): void => {
    const message = buildFindingsFixMessage(list);
    useChat.getState().appendUserTurn(message);
    host.send({ type: 'send-message', text: message });
  };

  return (
    <div className="vlm-findings" role="group" aria-label={tt(pluralKey('findings.count', findings.length), { count: findings.length })}>
      <div className="vlm-findings-head">
        <span className="min-w-0 flex-1">{tt(pluralKey('findings.count', findings.length), { count: findings.length })}</span>
        {pr !== null ? (
          <button type="button" className="vlm-rail-open-btn" disabled={busy} onClick={() => void startPrFix(pr)}>
            {tt('findings.fixPr')}
          </button>
        ) : (
          serious.length > 0 && (
            <button type="button" className="vlm-rail-open-btn" disabled={busy} onClick={() => fix(serious)}>
              {tt('findings.fixSerious')}
            </button>
          )
        )}
      </div>
      {rows.length === 0 ? (
        <p className="vlm-findings-none">{tt('findings.none')}</p>
      ) : (
        <ul className="vlm-findings-list">
          {rows.map((row, i) =>
            row.kind === 'text' ? (
              <li key={i} className="vlm-finding is-text">
                <p className="vlm-finding-issue">{row.raw}</p>
              </li>
            ) : (
              <FindingItem key={i} finding={row} onFix={pr === null ? () => fix([row]) : null} busy={busy} />
            )
          )}
        </ul>
      )}
    </div>
  );
}

function FindingItem({ finding, onFix, busy }: { finding: Finding; onFix: (() => void) | null; busy: boolean }) {
  const tt = useT();
  const Mark = iconForFile(finding.path);
  const where = finding.line ? `${finding.path}:${finding.line}` : finding.path;
  const open = (): void => peekFile(finding.path, finding.line ?? undefined);
  return (
    <li className={`vlm-finding is-${finding.severity}`}>
      <div className="vlm-finding-body">
        <div className="vlm-finding-meta">
          <span className="vlm-finding-sev">{tt(SEVERITY_KEY[finding.severity])}</span>
          <code
            className="vlm-md-inline-code vlm-file-ref"
            role="button"
            tabIndex={0}
            title={tt('changes.peek')}
            onClick={open}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                open();
              }
            }}
          >
            <Mark className="vlm-file-ref-icon" strokeWidth={1.9} aria-hidden />
            {where}
          </code>
        </div>
        <p className="vlm-finding-issue">{finding.issue}</p>
        {finding.fix && <p className="vlm-finding-fix">{finding.fix}</p>}
      </div>
      {onFix && (
        <button type="button" className="vlm-review-notes-clear vlm-finding-fix-btn" disabled={busy} onClick={onFix}>
          {tt('findings.fixOne')}
        </button>
      )}
    </li>
  );
}
