import type { components } from "@tradeflow/contracts";

export type ListAuctionsRDO = {
  items: components["schemas"]["Listing"][];
  nextCursor: string | null;
};
