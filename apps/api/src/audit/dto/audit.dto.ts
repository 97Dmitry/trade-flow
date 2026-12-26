export interface AuditEntryDTO {
  actorId: string | null;
  orgId: string | null;
  requestId: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  changes: Record<string, unknown> | null;
}
