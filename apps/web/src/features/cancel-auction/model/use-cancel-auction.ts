import { useMemo } from "react";
import { useSession } from "@/entities/session";
import { useCommandResponse, type CommandSnapshot } from "@/shared/lib/use-command-response";
import { cancelAuction } from "../api/cancel-auction";

export function useCancelAuction(id: string, snapshot: CommandSnapshot) {
  const { api, user, org } = useSession();
  const open = useMemo(
    () => () => cancelAuction(api, user.id, org.id, id),
    [api, user.id, org.id, id],
  );

  return useCommandResponse(
    open,
    snapshot,
    (status, replay) =>
      status >= 500 || [408, 429].includes(status) || (replay && [401, 403, 404].includes(status)),
  );
}
