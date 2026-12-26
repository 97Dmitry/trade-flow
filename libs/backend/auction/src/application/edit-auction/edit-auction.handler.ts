import type { AuctionAggregate } from '../../domain';
import { terms, type AuctionFields } from '../auction-fields';

export function editAuction(
  lot: AuctionAggregate,
  patch: AuctionFields & { expectedVersion: number },
) {
  return lot.edit(patch.expectedVersion, terms(patch));
}
