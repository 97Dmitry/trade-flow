import { fingerprint } from "@tradeflow/platform";
import type { AuctionAction } from "../../application/ports/auction-transaction.port";

// Имена операций и пути — часть формата уже выданных квитанций.
const policies = {
  CREATE_AUCTION: ["POST", "", 201],
  EDIT_AUCTION: ["PATCH", "", 200],
  CANCEL_AUCTION: ["POST", "/cancel", 200],
  PUBLISH_AUCTION: ["POST", "/publish", 200],
  PLACE_BID: ["POST", "/bids", 201],
} as const;

export function commandKey(action: AuctionAction) {
  const { operation, actorId, orgId, key, auctionId, body } = action;
  const [method, suffix, status] = policies[operation];
  const path = auctionId ? `/auctions/${auctionId}${suffix}` : "/auctions";

  return {
    status,
    claim: {
      operation,
      actorId,
      orgId,
      key,
      fingerprint: fingerprint(method, path, body),
      policy: {
        required: operation !== "EDIT_AUCTION",
        retention: operation === "PLACE_BID" ? "permanent" : "day",
      } as const,
    },
  };
}
