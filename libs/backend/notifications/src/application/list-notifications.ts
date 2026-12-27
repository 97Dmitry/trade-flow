import type { Page } from "@tradeflow/platform";

export type NotificationsQuery = Page & { unread?: string };
export interface NotificationItem {
  id: string;
  kind: string;
  resourceId: string | null;
  createdAt: Date;
  readAt: Date | null;
}
export type ListNotificationsRDO = { items: NotificationItem[]; nextCursor: string | null };
