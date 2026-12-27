import type { Page } from "@tradeflow/platform";

export type WorkspaceOrg = { id: string; role: string };
export type LotFilters = Page & { phase?: string };
export type ParticipationFilters = LotFilters & { participation?: string };
export type WorkspaceLot = {
  id: string;
  title: string;
  phase: "DRAFT" | "SCHEDULED" | "LIVE" | "SETTLING" | "CANCELLED" | "SOLD" | "UNSOLD";
  amountMinor: string | null;
  endsAt: string | null;
  participation: "LEADING" | "OUTBID" | "WON" | "LOST" | null;
};
export type WorkspaceResult = { items: WorkspaceLot[]; nextCursor: string | null };

export interface WorkspaceReader {
  lots(
    orgId: string,
    buying: boolean,
    includeDrafts: boolean,
    filters: ParticipationFilters,
  ): Promise<WorkspaceResult>;
}

// Значение входит в подпись курсора и для списка участий.
function canViewDrafts(org: WorkspaceOrg) {
  return org.role === "OWNER" || org.role === "MANAGER";
}

export class WorkspaceQueries {
  constructor(private readonly reader: WorkspaceReader) {}

  selling(org: WorkspaceOrg, filters: LotFilters): Promise<WorkspaceResult> {
    return this.reader.lots(org.id, false, canViewDrafts(org), filters);
  }

  buying(org: WorkspaceOrg, filters: ParticipationFilters): Promise<WorkspaceResult> {
    return this.reader.lots(org.id, true, canViewDrafts(org), filters);
  }
}
