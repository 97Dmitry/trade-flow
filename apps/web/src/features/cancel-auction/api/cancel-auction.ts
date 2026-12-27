import type { Api } from "@/shared/api";
import { commandIntent } from "@/shared/lib/command-intent";
import { cancelBody } from "../model/cancel-intent";

export function cancelAuction(api: Api, userId: string, organizationId: string, id: string) {
  const store = commandIntent(
    sessionStorage,
    {
      userId,
      organizationId,
      operation: "cancel",
      resourceId: id,
    },
    cancelBody,
    86_400_000,
  );

  return {
    store,
    submit(key: string, body: ReturnType<typeof cancelBody>, signal: AbortSignal) {
      return api("post", "/auctions/{id}/cancel", { params: { id }, body, key, signal });
    },
  };
}
