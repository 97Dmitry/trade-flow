import type { components } from '../../../../../libs/contracts/api';
export type ListAuctionsRDO = {
  items: components['schemas']['Listing'][];
  nextCursor: string | null;
};
