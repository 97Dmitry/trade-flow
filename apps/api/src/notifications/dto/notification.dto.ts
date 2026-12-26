export interface NotificationInputDTO {
  recipientUserId: string;
  orgId: string;
  sourceEventId?: string | null;
  kind: string;
  resourceId?: string | null;
}
