import { useSpend } from '@/stores/spend';
import { formatSpendCost, formatTokenCount, taskUsageUsd } from '@/lib/format-cost';
import { useT } from '@/i18n';
import type { TaskUsage } from '@shared/types';

/**
 * What a task cost: its tokens always, its dollars only when the user's own
 * price table knows the model. An unpriced model says so rather than show
 * $0.00 — unknown is not free.
 */
export function TaskUsageLine({ usage }: { usage: TaskUsage }) {
  const tt = useT();
  const priceTable = useSpend((s) => s.status?.limits.priceTable);
  const usd = formatSpendCost(taskUsageUsd(usage, priceTable));
  const tokens = tt('task.usage', { tokens: formatTokenCount(usage.inputTokens + usage.outputTokens), requests: usage.requests });
  return (
    <span title={usd ? undefined : tt('task.usageUnpriced', { model: usage.model })}>
      {tokens}
      {usd && ` · ${usd}`}
    </span>
  );
}
