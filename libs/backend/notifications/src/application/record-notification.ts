export type ParticipantNotice = { auctionId: string; eventId: string; version: number } & (
  | { kind: "OUTBID" | "SOLD" | "UNSOLD" | "WON"; orgId: string }
  | { kind: "LOST" }
);

export function recipientOrganization(notice: ParticipantNotice) {
  return notice.kind === "LOST" ? null : notice.orgId;
}
