import type { components } from "@tradeflow/contracts";

export type GetBidsRDO = { items: components["schemas"]["Bid"][]; nextCursor: string | null };
