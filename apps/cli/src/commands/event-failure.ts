const partition =
  /^tradeflow\.(?:(?:auctions|settlements)\.v1(?:\.recovery\.analytics)?|search-documents\.v1(?:\.recovery\.search)?):(0|[1-9]\d{0,9})$/;
const range = /^next=(0|[1-9]\d{0,18}) range=\[(0|[1-9]\d{0,18}),(0|[1-9]\d{0,18})\]$/;

export function eventFailure(message: string) {
  const fallback = "EVENT_OPERATION_FAILED";
  if (/^[A-Z_]{1,60}$/.test(message)) return message;
  if (message.length > 160) return fallback;

  const [code, key, ...detail] = message.split(" ");
  if (!key || !partition.test(key)) return fallback;
  if (code === "RANGE_LOST" && range.test(detail.join(" "))) return message;
  if (
    !detail.length &&
    ["MISSING_OFFSET", "GENERATION_REGRESSION", "UNPROVEN_PROGRESS"].includes(code)
  )
    return message;

  return fallback;
}
