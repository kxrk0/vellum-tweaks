import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { ModelReportPanel, mergeReport } from './ModelReportPanel';
import type { AuditLLMRequest, ModelHabitRow } from '@shared/types';

afterEach(cleanup);

const request = (model: string, status: 'ok' | 'error'): AuditLLMRequest =>
  ({ id: Math.random().toString(36), ts: 1, provider: 'deepseek', model, status, inputTokens: 1, outputTokens: 1 }) as never;

function stubApi(habits: ModelHabitRow[] | Error, records: AuditLLMRequest[] = []): void {
  (window as unknown as { api: unknown }).api = {
    modelReport: { habits: async () => { if (habits instanceof Error) throw habits; return habits; } },
    llmAudit: { list: async () => records },
  };
}

describe('mergeReport', () => {
  it('joins what the audit log and the repair record know, busiest model first', () => {
    const rows = mergeReport(
      [{ model: 'a', provider: 'p', calls: 3, failed: 1, rated: false }],
      [{ model: 'b', turns: 40, repairs: [] }, { model: 'a', turns: 2, repairs: [] }]
    );
    expect(rows.map((r) => [r.model, !!r.requests, !!r.habits])).toEqual([
      ['b', false, true],
      ['a', true, true],
    ]);
  });
});

describe('ModelReportPanel', () => {
  it("names a model's repairs and marks the one now in its instructions", async () => {
    stubApi(
      [
        {
          model: 'deepseek-flash',
          turns: 40,
          repairs: [
            { kind: 'said-twice', count: 12, rate: 0.3, inPrompt: true },
            { kind: 'cut-off', count: 1, rate: 0.025, inPrompt: false },
          ],
        },
      ],
      Array.from({ length: 10 }, (_, i) => request('deepseek-flash', i < 2 ? 'error' : 'ok'))
    );
    render(<ModelReportPanel />);
    expect(await screen.findByText('deepseek-flash')).toBeInTheDocument();
    expect(screen.getByText('Gave the answer twice')).toBeInTheDocument();
    expect(screen.getByText('Ran out of output room')).toBeInTheDocument();
    expect(screen.getAllByText('in its instructions')).toHaveLength(1);
    expect(screen.getByText('10 requests · 20% failed')).toBeInTheDocument();
  });

  it('says so when the report cannot be read, rather than showing an empty one', async () => {
    stubApi(new Error('no handler'));
    render(<ModelReportPanel />);
    await waitFor(() => expect(screen.getByText(/could not be read: no handler/)).toBeInTheDocument());
    expect(screen.queryByText(/No model has run/)).toBeNull();
  });
});
