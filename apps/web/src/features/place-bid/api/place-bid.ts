import type { Api } from "@/shared/api";

export function placeBid(
  api: Api,
  id: string,
  key: string,
  amountMinor: string,
  signal: AbortSignal,
) {
  return api("post", "/auctions/{id}/bids", {
    params: { id },
    body: { amountMinor },
    key,
    signal,
  });
}
