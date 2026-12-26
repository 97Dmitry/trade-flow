import { reconcile } from '@tradeflow/ledger';
import { log, metrics } from '@tradeflow/platform';
export async function observeLedger() {
  const { discrepancies, ok } = await reconcile();
  for (const [invariant, value] of Object.entries(discrepancies))
    metrics.discrepancies.set({ invariant }, value);
  metrics.reconciledAt.setToCurrentTime();
  if (!ok) log.error({ operation: 'reconcile', code: 'LEDGER_MISMATCH', discrepancies });
}
