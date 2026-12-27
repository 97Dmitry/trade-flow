import type { components } from "@tradeflow/contracts";

export type ListNotificationsRDO = {
  items: components["schemas"]["Notification"][];
  nextCursor: string | null;
};
