import { randomUUID } from "node:crypto";
import { AuctionRejection, InsufficientFunds } from "@tradeflow/auction";
import { current } from "@tradeflow/platform";

// Сериализуем только окончательные бизнес-отказы до commit. Остальные ошибки
// прерывают транзакцию и попадают в общий фильтр, не занимая ключ.
export function auctionRefusal(error: unknown, requestId?: string) {
  if (!(error instanceof AuctionRejection || error instanceof InsufficientFunds)) return;

  const { code, message } = error;
  if (code === "INVALID_PRICE" || code === "INVALID_FIELDS") return;

  // Доступ покупателя проверен до захвата ключа. Работа у продавца —
  // предметный запрет для этой ставки, даже если членство позже отзовут.
  const status =
    code === "OWN_AUCTION"
      ? 403
      : code === "INSUFFICIENT_FUNDS" || code === "INVALID_SCHEDULE"
        ? 422
        : 409;
  const details = error instanceof AuctionRejection ? error.details : undefined;

  return {
    status,
    body: {
      code,
      message,
      ...(details ? { details } : {}),
      requestId: requestId ?? current.getStore()?.requestId ?? randomUUID(),
    },
  };
}
