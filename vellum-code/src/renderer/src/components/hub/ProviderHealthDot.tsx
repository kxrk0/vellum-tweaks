/**
 * ProviderHealthDot — single-pixel-grade indicator that reflects the most
 * recent LLM request's status (success / error / blocked). Tucks into the
 * top bar to the LEFT of HubSpendChip so the user sees connection trouble
 * before the spend impact.
 *
 *   ● green   = last request succeeded
 *   ● amber   = last request was blocked by spend limits
 *   ● red     = last request errored (network, auth, model rejection)
 *   (hidden) = no requests on record yet (fresh install)
 *
 * Subscribes to window.api.llmAudit.onRecorded + a one-shot list() seed so
 * we don't have to wait for the next request to populate. Click opens the
 * LLM Audit settings tab so the user can inspect the failure trail.
 */

import { useEffect, useState } from 'react';
import type { AuditLLMRequest } from '@shared/types';

type HealthState = 'ok' | 'error' | 'blocked';

function stateForRecord(r: AuditLLMRequest | null): HealthState | null {
  if (!r) return null;
  if (r.status === 'success') return 'ok';
  if (r.status === 'blocked') return 'blocked';
  return 'error';
}

const STATE_STYLE: Record<HealthState, { color: string; label: string }> = {
  ok:      { color: '#50e3c2', label: 'last request OK' },
  blocked: { color: '#f5a623', label: 'last request blocked by spend limits' },
  error:   { color: '#ee0000', label: 'last request errored' },
};

function openAuditSettings(): void {
  window.dispatchEvent(
    new CustomEvent('vlm:open-settings', { detail: { tab: 'llm-audit' } })
  );
}

export function ProviderHealthDot() {
  const [latest, setLatest] = useState<AuditLLMRequest | null>(null);

  useEffect(() => {
    const api = window.api?.llmAudit;
    if (!api) return;

    let cancelled = false;
    // Seed from the most recent record so the chip lights up immediately.
    void api
      .list({ limit: 1 })
      .then((records) => {
        if (cancelled) return;
        if (records.length > 0) setLatest(records[0] ?? null);
      })
      .catch(() => { /* audit not available — chip stays hidden */ });

    const unsub = api.onRecorded((r) => setLatest(r));
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  const state = stateForRecord(latest);
  if (!state || !latest) return null;

  const style = STATE_STYLE[state];
  const provider = latest.provider;
  const model = latest.model;
  const ago = formatAgo(Date.now() - latest.ts);
  const errBit = latest.errorKind ? ` — ${latest.errorKind}` : '';
  const title = `${provider} · ${model} · ${style.label}${errBit} (${ago} ago). Click for audit log.`;

  return (
    <button
      type="button"
      onClick={openAuditSettings}
      title={title}
      aria-label={title}
      className="app-region-no-drag inline-flex h-5 w-5 items-center justify-center rounded-full transition-colors hover:bg-[var(--bg-elevated)]"
    >
      <span
        aria-hidden
        className="block h-2 w-2 rounded-full"
        style={{
          background: style.color,
          boxShadow: state === 'error' ? `0 0 6px ${style.color}80` : undefined,
        }}
      />
    </button>
  );
}

function formatAgo(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  return `${d}d`;
}
