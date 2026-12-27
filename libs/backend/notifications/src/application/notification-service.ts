import type { ListNotificationsRDO, NotificationsQuery } from "./list-notifications";
import type { MarkReadRDO } from "./mark-read";

export abstract class NotificationService {
  abstract list(org: string, user: string, q: NotificationsQuery): Promise<ListNotificationsRDO>;
  abstract read(org: string, user: string, id: string): Promise<MarkReadRDO>;
}
