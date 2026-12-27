import type { components } from "@tradeflow/contracts";

export type DealRDO = components["schemas"]["Deal"];
export type WorkspaceResultRDO = {
  items: components["schemas"]["WorkspaceLot"][];
  nextCursor: string | null;
};
