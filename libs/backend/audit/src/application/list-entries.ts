import type { Page, Period } from "@tradeflow/platform";
import type { AuditEntryDTO } from "./append-entry";

export type AuditQuery = Page & Period & { action?: string };
export type AuditItem = Pick<AuditEntryDTO, "actorId" | "action" | "entityType" | "entityId"> & {
  id: string;
  createdAt: Date;
  changes: Record<string, unknown>;
};
export type ListAuditRDO = { items: AuditItem[]; nextCursor: string | null };
