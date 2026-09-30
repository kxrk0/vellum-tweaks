import { CircleAlert, CircleCheck, CircleDashed, CircleMinus, Loader2 } from 'lucide-react';
import { useT, type TranslationKey } from '@/i18n';
import type { AcceptanceNotRunCode, AcceptanceResult } from '@shared/types';

/** A done-when line that did not run, by why — in the reader's language (`reason` is the English an older runner sends). */
const NOT_RUN_KEY: Record<AcceptanceNotRunCode, TranslationKey> = {
  'app-closed': 'acceptance.notRun.appClosed',
  'timed-out': 'acceptance.notRun.timedOut',
  stopped: 'acceptance.notRun.stopped',
  failed: 'acceptance.notRun.failed',
  'no-folder': 'acceptance.notRun.noFolder',
};

/**
 * A task's `done:` commands and what each said in its worktree. The command
 * is shown as typed — it is the user's own sentence of what done means —
 * with its verdict beside it; a failure's last lines follow unless `compact`
 * (the attempts lanes, where the comparison is the verdicts, not the logs).
 */
export function AcceptanceList({ results, compact = false }: { results: readonly AcceptanceResult[]; compact?: boolean }) {
  const tt = useT();
  const passed = results.filter((r) => r.status === 'pass').length;
  return (
    <div className="vlm-acceptance">
      <div className="vlm-acceptance-head">
        {tt('acceptance.title')}
        <span className="vlm-acceptance-score">{tt('acceptance.score', { passed, total: results.length })}</span>
      </div>
      <ul>
        {results.map((r, i) => {
          const common = { size: 12, strokeWidth: 2, 'aria-hidden': true as const };
          const verdict =
            r.status === 'pass'
              ? tt('acceptance.pass')
              : r.status === 'fail'
                ? r.exitCode === null
                  ? tt('acceptance.failNoCode')
                  : tt('acceptance.fail', { code: r.exitCode })
                : r.status === 'running'
                  ? tt('acceptance.running')
                  : r.status === 'pending'
                    ? tt('acceptance.pending')
                    : tt('acceptance.notRun', { reason: r.code ? tt(NOT_RUN_KEY[r.code]) : r.reason });
          return (
            <li key={i} className={`vlm-acceptance-row is-${r.status}`}>
              <span className="vlm-acceptance-mark">
                {r.status === 'pass' ? (
                  <CircleCheck {...common} />
                ) : r.status === 'fail' ? (
                  <CircleAlert {...common} />
                ) : r.status === 'running' ? (
                  <Loader2 {...common} className="animate-spin" />
                ) : r.status === 'pending' ? (
                  <CircleDashed {...common} />
                ) : (
                  <CircleMinus {...common} />
                )}
              </span>
              <code className="vlm-acceptance-command">{r.command}</code>
              <span className="vlm-acceptance-verdict">{verdict}</span>
              {!compact && r.status === 'fail' && r.tail && <pre className="vlm-acceptance-tail">{r.tail}</pre>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
