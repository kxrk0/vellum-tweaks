import { useEffect, useState } from 'react';
import { digestRequests, type ModelDigest } from '@shared/audit-digest';
import type { ModelHabitRow, RepairKind } from '@shared/types';
import { useLocaleStore, useT } from '@/i18n';
import type { TranslationKey } from '@/i18n/en';
import { unwrapIpcError } from '@/lib/ipc-error';
import { SettingsPanel } from './SettingsPanel';

/**
 * The model report: per model, on this machine, how its requests went and
 * what the harness had to repair in its output. The repairs are the part
 * nothing showed before — each one was fixed silently, so the reader saw a
 * clean turn and never learned which model needed fixing. A habit past the
 * gate is marked "in its instructions": that model's prompt now names it.
 */

/** Enough history to rank models by, without reading the whole log. */
const AUDIT_WINDOW = 2000;

const KIND_LABEL: Record<RepairKind, TranslationKey> = {
  'tag-wrapped-args': 'modelreport.kind.tagWrapped',
  'typed-tool-call': 'modelreport.kind.typedCall',
  'completion-leak': 'modelreport.kind.completionLeak',
  'arg-leak': 'modelreport.kind.argLeak',
  'said-twice': 'modelreport.kind.saidTwice',
  'cut-off': 'modelreport.kind.cutOff',
};

interface ReportRow {
  model: string;
  requests?: ModelDigest;
  habits?: ModelHabitRow;
}

/** One row per model either source knows, busiest first. */
export function mergeReport(requests: readonly ModelDigest[], habits: readonly ModelHabitRow[]): ReportRow[] {
  const rows = new Map<string, ReportRow>();
  for (const r of requests) rows.set(r.model, { ...rows.get(r.model), model: r.model, requests: r });
  for (const h of habits) rows.set(h.model, { ...rows.get(h.model), model: h.model, habits: h });
  const weight = (r: ReportRow): number => Math.max(r.requests?.calls ?? 0, r.habits?.turns ?? 0);
  return [...rows.values()].sort((a, b) => weight(b) - weight(a));
}

export function ModelReportPanel() {
  const tt = useT();
  const locale = useLocaleStore((s) => s.locale);
  const [rows, setRows] = useState<ReportRow[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    Promise.all([window.api.modelReport.habits(), window.api.llmAudit.list({ limit: AUDIT_WINDOW })])
      .then(([habits, records]) => {
        if (live) setRows(mergeReport(digestRequests(records).models, habits));
      })
      .catch((err: unknown) => {
        if (live) setFailure(unwrapIpcError(err));
      });
    return () => {
      live = false;
    };
  }, []);

  // The locale places the sign: "5%" in English, "%5" in Turkish.
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 });
  const pct = (n: number): string => percent.format(n);

  return (
    <SettingsPanel title={tt('modelreport.title')} note={tt('modelreport.note')}>
      {failure ? (
        <p className="vlm-model-report-empty is-failed">{tt('modelreport.failed', { why: failure })}</p>
      ) : rows === null ? null : rows.length === 0 ? (
        <p className="vlm-model-report-empty">{tt('modelreport.empty')}</p>
      ) : (
        <ul className="vlm-model-report">
          {rows.map((r) => (
            <li key={r.model} className="vlm-model-report-row">
              <div className="vlm-model-report-head">
                <span className="vlm-model-report-name">{r.model}</span>
                {r.requests && (
                  <span className="vlm-model-report-meta">
                    {tt('modelreport.requests', {
                      calls: r.requests.calls,
                      failed: r.requests.rated ? pct(r.requests.failed / r.requests.calls) : r.requests.failed,
                    })}
                  </span>
                )}
              </div>
              {r.habits && r.habits.repairs.length > 0 ? (
                <ul className="vlm-model-report-habits">
                  {r.habits.repairs.map((h) => (
                    <li key={h.kind} className={h.inPrompt ? 'is-in-prompt' : undefined}>
                      <span className="min-w-0 flex-1">{tt(KIND_LABEL[h.kind])}</span>
                      <span className="vlm-model-report-rate">
                        {tt('modelreport.rate', { pct: pct(h.rate), turns: r.habits!.turns })}
                      </span>
                      {h.inPrompt && <span className="vlm-model-report-chip">{tt('modelreport.inPrompt')}</span>}
                    </li>
                  ))}
                </ul>
              ) : r.habits ? (
                <p className="vlm-model-report-clean">{tt('modelreport.clean', { turns: r.habits.turns })}</p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </SettingsPanel>
  );
}
