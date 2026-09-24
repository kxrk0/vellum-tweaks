/**
 * A hard spending cap for `npm run eval -- --max-usd <n>`.
 *
 * An eval run is real API spend, and one task on one model has been seen to
 * take 10 tool calls on one run and 37 on the next for the identical prompt —
 * so a sweep sized by the median can still be blown by a single run. The cap
 * is enforced twice: before a run starts (is there room for one more?) and
 * WHILE it runs, from the token counts streaming out of it, so a run that
 * spirals is killed at the line rather than after it.
 *
 * Priced from the catalogue the run reports (`model-pricing`), cache reads at
 * the discounted rate — DeepSeek bills a cache hit at 2% of a miss, and
 * pricing every token as a miss would stop a sweep at a tenth of its budget.
 * Child agents' usage counts too: it arrives wrapped in `subagent-event`, and
 * the fold the summary uses never saw it.
 */

/** Dollars for these counts, or null when the model has no metered price. */
export function usageCostUsd(usage, pricing) {
  if (!pricing) return null;
  const inRate = pricing.inputCostPerMTok;
  const outRate = pricing.outputCostPerMTok;
  if (typeof inRate !== 'number' || typeof outRate !== 'number') return null;
  const discount = typeof pricing.cacheHitDiscount === 'number' ? pricing.cacheHitDiscount : 1;
  const cached = Math.min(usage.cacheReadTokens ?? 0, usage.inputTokens ?? 0);
  const missed = (usage.inputTokens ?? 0) - cached;
  return (missed * inRate + cached * inRate * discount + (usage.outputTokens ?? 0) * outRate) / 1e6;
}

/** Reads one run's NDJSON as it streams and keeps its running cost. */
export class RunMeter {
  constructor() {
    this.pricing = null;
    this.usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
    this.partial = '';
    /** The dearest single model turn so far. Usage arrives only when a turn
     *  ENDS, so the cap has to be kept against the next one before it starts:
     *  a check on arrival alone overshot $0.075 to $0.078 in one measured run. */
    this.dearestTurnUsd = 0;
  }

  /** Feed a chunk of stdout; lines may arrive split across chunks. */
  feed(chunk) {
    const text = this.partial + chunk;
    const lines = text.split('\n');
    this.partial = lines.pop() ?? '';
    for (const line of lines) this.line(line);
  }

  line(line) {
    if (!line.trim()) return;
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      return;
    }
    if (ev.type === 'model-pricing') {
      this.pricing = {
        inputCostPerMTok: ev.inputCostPerMTok,
        outputCostPerMTok: ev.outputCostPerMTok,
        cacheHitDiscount: ev.cacheHitDiscount,
      };
      return;
    }
    const usage = ev.type === 'token-usage' ? ev : ev.type === 'subagent-event' && ev.event?.type === 'token-usage' ? ev.event : null;
    if (!usage) return;
    this.usage.inputTokens += usage.inputTokens ?? 0;
    this.usage.outputTokens += usage.outputTokens ?? 0;
    this.usage.cacheReadTokens += usage.cacheReadTokens ?? 0;
    const turn = usageCostUsd(usage, this.pricing);
    if (turn !== null) this.dearestTurnUsd = Math.max(this.dearestTurnUsd, turn);
  }

  /** Dollars so far; null while the price is unknown or not metered. */
  costUsd() {
    return usageCostUsd(this.usage, this.pricing);
  }
}

/**
 * The sweep's ledger. A run starts only when the room left covers the most
 * expensive run seen so far (or `firstRunReserveUsd` before any has finished),
 * and a live run is stopped when the ledger plus its running cost reaches
 * the cap.
 */
export class SweepBudget {
  constructor(capUsd, firstRunReserveUsd) {
    this.capUsd = capUsd;
    this.firstRunReserveUsd = firstRunReserveUsd;
    this.spentUsd = 0;
    this.worstRunUsd = 0;
  }

  roomForAnother() {
    const reserve = this.worstRunUsd > 0 ? this.worstRunUsd : this.firstRunReserveUsd;
    return this.spentUsd + reserve <= this.capUsd;
  }

  /** True when the run so far, plus one more turn as dear as its dearest,
   *  would reach the cap — the next turn is stopped before it is paid for. */
  overWith(liveRunUsd, nextTurnUsd = 0) {
    return this.spentUsd + liveRunUsd + nextTurnUsd >= this.capUsd;
  }

  settle(runUsd) {
    this.spentUsd += runUsd;
    this.worstRunUsd = Math.max(this.worstRunUsd, runUsd);
  }
}
