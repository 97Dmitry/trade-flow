import { SettlementFailure, type CloseAuctionHandler } from "@tradeflow/auction";
import { current, log, metrics } from "@tradeflow/platform";

const retryDelayMs = 5_000;

export async function closeDueAuction(handler: CloseAuctionHandler) {
  let result;

  try {
    result = await handler.closeNext();
  } catch (error) {
    if (!(error instanceof SettlementFailure)) throw error;
    metrics.observeTask("settlement", "write", false);
    log.error({
      operation: "settlement",
      requestId: current.getStore()?.requestId,
      auctionId: error.auctionId,
      code: error.code,
      retryDelayMs,
    });
    await handler.recordRetry(error, retryDelayMs);
    throw error;
  }

  if (!result) return false;
  metrics.observeTask("settlement", "write", true);
  // Не считаем откатившуюся попытку успешным закрытием.
  metrics.closing.observe(result.lagMs / 1000);

  return true;
}
