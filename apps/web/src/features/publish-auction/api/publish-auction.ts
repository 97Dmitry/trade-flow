import type { Api } from "@/shared/api";
import { commandIntent } from "@/shared/lib/command-intent";
import { publishBody } from "../model/publish-intent";

export function publishAuction(api: Api, userId: string, organizationId: string, id: string) {
  const store = commandIntent(
    sessionStorage,
    {
      userId,
      organizationId,
      operation: "publish",
      resourceId: id,
    },
    publishBody,
    86_400_000,
  );

  return {
    store,
    submit(key: string, body: ReturnType<typeof publishBody>, signal: AbortSignal) {
      return api("post", "/auctions/{id}/publish", { params: { id }, body, key, signal });
    },
  };
}
