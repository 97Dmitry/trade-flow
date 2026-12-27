import { reconcileScheduled } from "@tradeflow/ledger";
import { log, metrics } from "@tradeflow/platform";

export async function observeLedger() {
  try {
    const report = await reconcileScheduled();

    if (report.last && report.discrepancies) {
      metrics.recordSnapshot(report.last.getTime() / 1000);
      for (const [invariant, value] of Object.entries(report.discrepancies))
        metrics.discrepancies.set({ invariant }, value);
    }

    if (report.clean) metrics.reconciledCleanAt.set(report.clean.getTime() / 1000);
    if ("seconds" in report) {
      metrics.reconcileDuration.observe({ outcome: report.state }, report.seconds);
      if (report.state === "mismatch")
        log.error({
          operation: "reconcile",
          code: "LEDGER_MISMATCH",
          discrepancies: report.discrepancies,
        });

      if (report.state === "error") {
        metrics.reconcileErrors.inc();
        log.error({ operation: "reconcile", code: "LEDGER_SCAN_FAILED" });
      }
    } else metrics.reconcileSkips.inc({ reason: report.state });
  } catch (error) {
    metrics.reconcileErrors.inc();
    throw error;
  }
}
