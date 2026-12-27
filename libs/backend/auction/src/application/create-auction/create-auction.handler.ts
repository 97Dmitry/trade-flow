import { AuctionAggregate } from "../../domain";
import { terms, type AuctionFields } from "../auction-fields";

export function createAuction(
  id: string,
  sellerOrgId: string,
  creatorId: string,
  fields: AuctionFields & { title: string },
) {
  return AuctionAggregate.draft(id, sellerOrgId, creatorId, {
    ...terms(fields),
    title: fields.title,
  });
}
