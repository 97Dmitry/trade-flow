export type MarkReadRDO = { status: "read" | "missing" | "forbidden" };

export interface InboxTransaction {
  lockMember(user: string, org: string): Promise<boolean>;
  markRead(org: string, user: string, id: string): Promise<boolean>;
}

export async function markRead(tx: InboxTransaction, org: string, user: string, id: string) {
  if (!(await tx.lockMember(user, org))) return "forbidden";

  return (await tx.markRead(org, user, id)) ? "read" : "missing";
}
