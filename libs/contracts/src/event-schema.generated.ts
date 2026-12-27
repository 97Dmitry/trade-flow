// Генерируется pnpm events:generate из events/v1.
export type IntegrationEvent =
  | AuctionCancelled
  | AuctionClosed
  | AuctionPublished
  | BidAccepted
  | DealSettled
  | AuctionSearchDocumentChanged
  | NotificationRecorded;
export type Id = string;
export type Instant = string;
export type Minor = string;
export type Count = number;

export interface AuctionCancelled {
  eventId: Id;
  eventType: "AuctionCancelled";
  schemaVersion: 1;
  auctionId: Id;
  aggregateVersion: string;
  occurredAt: Instant;
  data: {
    snapshot: Snapshot;
  };
}
export interface Snapshot {
  sellerOrgId: Id;
  categoryCode: string;
  city: string;
  startsAt: Instant;
  endsAt: Instant;
  status: "PUBLISHED" | "CANCELLED" | "SOLD" | "UNSOLD";
  startMinor: Minor;
  currentMinor: Minor | null;
  bidCount: Count;
}
export interface AuctionClosed {
  eventId: Id;
  eventType: "AuctionClosed";
  schemaVersion: 1;
  auctionId: Id;
  aggregateVersion: string;
  occurredAt: Instant;
  data: {
    snapshot: Snapshot;
    closedAt: Instant;
    winningBidId: Id | null;
  };
}
export interface AuctionPublished {
  eventId: Id;
  eventType: "AuctionPublished";
  schemaVersion: 1;
  auctionId: Id;
  aggregateVersion: string;
  occurredAt: Instant;
  data: {
    snapshot: Snapshot;
  };
}
export interface BidAccepted {
  eventId: Id;
  eventType: "BidAccepted";
  schemaVersion: 1;
  auctionId: Id;
  aggregateVersion: string;
  occurredAt: Instant;
  data: {
    bidId: Id;
    bidderOrgId: Id;
    ordinal: number;
    amountMinor: Minor;
    acceptedAt: Instant;
    previousEndsAt: Instant;
    snapshot: Snapshot;
  };
}
export interface DealSettled {
  eventId: Id;
  eventType: "DealSettled";
  schemaVersion: 1;
  auctionId: Id;
  aggregateVersion: string;
  occurredAt: Instant;
  data: {
    dealId: Id;
    winningBidId: Id;
    sellerOrgId: Id;
    buyerOrgId: Id;
    amountMinor: Minor;
    settledAt: Instant;
  };
}
export interface AuctionSearchDocumentChanged {
  eventId: Id;
  eventType: "AuctionSearchDocumentChanged";
  schemaVersion: 1;
  auctionId: Id;
  aggregateVersion: string;
  occurredAt: Instant;
  data:
    | {
        visible: false;
      }
    | {
        visible: true;
        document: {
          title: string;
          description: string;
          sellerName: string;
          categoryCode: string;
          city: string;
          publishedAt: Instant;
          startsAt: Instant;
          endsAt: Instant;
          status: "PUBLISHED";
          startMinor: Minor;
          currentMinor: Minor | null;
          bidCount: Count;
        };
      };
}
export interface NotificationRecorded {
  eventId: Id;
  eventType: "NotificationRecorded";
  schemaVersion: 1;
  auctionId: Id;
  aggregateVersion: string;
  occurredAt: Instant;
  data: {
    notificationId: Id;
    recipientUserId: Id;
    orgId: Id;
    kind: "OUTBID" | "SOLD" | "WON" | "LOST" | "UNSOLD";
    recordedAt: Instant;
  };
}

export const streams = {
  "AuctionCancelled": "auctions",
  "AuctionClosed": "auctions",
  "AuctionPublished": "auctions",
  "BidAccepted": "auctions",
  "DealSettled": "settlements",
  "AuctionSearchDocumentChanged": "search-documents",
  "NotificationRecorded": "notifications"
} as const;
export const schema = {"$schema":"http://json-schema.org/draft-07/schema#","definitions":{"id":{"type":"string","format":"uuid","pattern":"^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$"},"instant":{"type":"string","format":"date-time","pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\\.[0-9]{3}Z$"},"minor":{"type":"string","pattern":"^([1-9][0-9]{0,13}|100000000000000)$"},"count":{"type":"integer","minimum":0,"maximum":2147483647},"snapshot":{"type":"object","additionalProperties":false,"required":["sellerOrgId","categoryCode","city","startsAt","endsAt","status","startMinor","currentMinor","bidCount"],"properties":{"sellerOrgId":{"$ref":"#/definitions/id"},"categoryCode":{"type":"string","minLength":1},"city":{"type":"string","minLength":1},"startsAt":{"$ref":"#/definitions/instant"},"endsAt":{"$ref":"#/definitions/instant"},"status":{"enum":["PUBLISHED","CANCELLED","SOLD","UNSOLD"]},"startMinor":{"$ref":"#/definitions/minor"},"currentMinor":{"anyOf":[{"$ref":"#/definitions/minor"},{"type":"null"}]},"bidCount":{"$ref":"#/definitions/count"}}}},"oneOf":[{"title":"AuctionCancelled","type":"object","additionalProperties":false,"required":["eventId","eventType","schemaVersion","auctionId","aggregateVersion","occurredAt","data"],"properties":{"eventId":{"$ref":"#/definitions/id"},"eventType":{"const":"AuctionCancelled"},"schemaVersion":{"const":1},"auctionId":{"$ref":"#/definitions/id"},"aggregateVersion":{"type":"string","pattern":"^[1-9][0-9]{0,18}$"},"occurredAt":{"$ref":"#/definitions/instant"},"data":{"type":"object","additionalProperties":false,"required":["snapshot"],"properties":{"snapshot":{"$ref":"#/definitions/snapshot"}}}}},{"title":"AuctionClosed","type":"object","additionalProperties":false,"required":["eventId","eventType","schemaVersion","auctionId","aggregateVersion","occurredAt","data"],"properties":{"eventId":{"$ref":"#/definitions/id"},"eventType":{"const":"AuctionClosed"},"schemaVersion":{"const":1},"auctionId":{"$ref":"#/definitions/id"},"aggregateVersion":{"type":"string","pattern":"^[1-9][0-9]{0,18}$"},"occurredAt":{"$ref":"#/definitions/instant"},"data":{"type":"object","additionalProperties":false,"required":["snapshot","closedAt","winningBidId"],"properties":{"snapshot":{"$ref":"#/definitions/snapshot"},"closedAt":{"$ref":"#/definitions/instant"},"winningBidId":{"anyOf":[{"$ref":"#/definitions/id"},{"type":"null"}]}}}}},{"title":"AuctionPublished","type":"object","additionalProperties":false,"required":["eventId","eventType","schemaVersion","auctionId","aggregateVersion","occurredAt","data"],"properties":{"eventId":{"$ref":"#/definitions/id"},"eventType":{"const":"AuctionPublished"},"schemaVersion":{"const":1},"auctionId":{"$ref":"#/definitions/id"},"aggregateVersion":{"type":"string","pattern":"^[1-9][0-9]{0,18}$"},"occurredAt":{"$ref":"#/definitions/instant"},"data":{"type":"object","additionalProperties":false,"required":["snapshot"],"properties":{"snapshot":{"$ref":"#/definitions/snapshot"}}}}},{"title":"BidAccepted","type":"object","additionalProperties":false,"required":["eventId","eventType","schemaVersion","auctionId","aggregateVersion","occurredAt","data"],"properties":{"eventId":{"$ref":"#/definitions/id"},"eventType":{"const":"BidAccepted"},"schemaVersion":{"const":1},"auctionId":{"$ref":"#/definitions/id"},"aggregateVersion":{"type":"string","pattern":"^[1-9][0-9]{0,18}$"},"occurredAt":{"$ref":"#/definitions/instant"},"data":{"type":"object","additionalProperties":false,"required":["bidId","bidderOrgId","ordinal","amountMinor","acceptedAt","previousEndsAt","snapshot"],"properties":{"bidId":{"$ref":"#/definitions/id"},"bidderOrgId":{"$ref":"#/definitions/id"},"ordinal":{"type":"integer","minimum":1,"maximum":2147483647},"amountMinor":{"$ref":"#/definitions/minor"},"acceptedAt":{"$ref":"#/definitions/instant"},"previousEndsAt":{"$ref":"#/definitions/instant"},"snapshot":{"$ref":"#/definitions/snapshot"}}}}},{"title":"DealSettled","type":"object","additionalProperties":false,"required":["eventId","eventType","schemaVersion","auctionId","aggregateVersion","occurredAt","data"],"properties":{"eventId":{"$ref":"#/definitions/id"},"eventType":{"const":"DealSettled"},"schemaVersion":{"const":1},"auctionId":{"$ref":"#/definitions/id"},"aggregateVersion":{"type":"string","pattern":"^[1-9][0-9]{0,18}$"},"occurredAt":{"$ref":"#/definitions/instant"},"data":{"type":"object","additionalProperties":false,"required":["dealId","winningBidId","sellerOrgId","buyerOrgId","amountMinor","settledAt"],"properties":{"dealId":{"$ref":"#/definitions/id"},"winningBidId":{"$ref":"#/definitions/id"},"sellerOrgId":{"$ref":"#/definitions/id"},"buyerOrgId":{"$ref":"#/definitions/id"},"amountMinor":{"$ref":"#/definitions/minor"},"settledAt":{"$ref":"#/definitions/instant"}}}}},{"title":"AuctionSearchDocumentChanged","type":"object","additionalProperties":false,"required":["eventId","eventType","schemaVersion","auctionId","aggregateVersion","occurredAt","data"],"properties":{"eventId":{"$ref":"#/definitions/id"},"eventType":{"const":"AuctionSearchDocumentChanged"},"schemaVersion":{"const":1},"auctionId":{"$ref":"#/definitions/id"},"aggregateVersion":{"type":"string","pattern":"^[1-9][0-9]{0,18}$"},"occurredAt":{"$ref":"#/definitions/instant"},"data":{"oneOf":[{"type":"object","additionalProperties":false,"required":["visible"],"properties":{"visible":{"const":false}}},{"type":"object","additionalProperties":false,"required":["visible","document"],"properties":{"visible":{"const":true},"document":{"type":"object","additionalProperties":false,"required":["title","description","sellerName","categoryCode","city","publishedAt","startsAt","endsAt","status","startMinor","currentMinor","bidCount"],"properties":{"title":{"type":"string","minLength":1},"description":{"type":"string","minLength":1},"sellerName":{"type":"string","minLength":1},"categoryCode":{"type":"string","minLength":1},"city":{"type":"string","minLength":1},"publishedAt":{"$ref":"#/definitions/instant"},"startsAt":{"$ref":"#/definitions/instant"},"endsAt":{"$ref":"#/definitions/instant"},"status":{"const":"PUBLISHED"},"startMinor":{"$ref":"#/definitions/minor"},"currentMinor":{"anyOf":[{"$ref":"#/definitions/minor"},{"type":"null"}]},"bidCount":{"$ref":"#/definitions/count"}}}}}]}}},{"title":"NotificationRecorded","type":"object","additionalProperties":false,"required":["eventId","eventType","schemaVersion","auctionId","aggregateVersion","occurredAt","data"],"properties":{"eventId":{"$ref":"#/definitions/id"},"eventType":{"const":"NotificationRecorded"},"schemaVersion":{"const":1},"auctionId":{"$ref":"#/definitions/id"},"aggregateVersion":{"type":"string","pattern":"^[1-9][0-9]{0,18}$"},"occurredAt":{"$ref":"#/definitions/instant"},"data":{"type":"object","additionalProperties":false,"required":["notificationId","recipientUserId","orgId","kind","recordedAt"],"properties":{"notificationId":{"$ref":"#/definitions/id"},"recipientUserId":{"$ref":"#/definitions/id"},"orgId":{"$ref":"#/definitions/id"},"kind":{"enum":["OUTBID","SOLD","WON","LOST","UNSOLD"]},"recordedAt":{"$ref":"#/definitions/instant"}}}}}]};
