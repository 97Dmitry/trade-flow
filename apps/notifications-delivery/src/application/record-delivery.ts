import {
  ProjectionConflict,
  type IntegrationEvent,
  type NotificationRecorded,
} from "@tradeflow/platform";

export interface Inbox {
  record(event: NotificationRecorded): Promise<boolean>;
}

export function recordDelivery(inbox: Inbox, event: IntegrationEvent) {
  if (event.eventType !== "NotificationRecorded") throw new ProjectionConflict();

  return inbox.record(event);
}
