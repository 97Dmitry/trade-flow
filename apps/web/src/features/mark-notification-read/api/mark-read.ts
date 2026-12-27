import type { Api } from "@/shared/api";

export function markRead(api: Api, id: string) {
  return api("patch", "/notifications/{id}/read", { params: { id } });
}
