import type { Api } from "@/shared/api";

export function readAuction(api: Api, id: string, signal?: AbortSignal) {
  return api("get", "/auctions/{id}", { params: { id }, signal });
}
