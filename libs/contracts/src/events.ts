import { Ajv } from "ajv";
import formats from "ajv-formats";
import { schema, streams, type IntegrationEvent } from "./event-schema.generated.js";

export { streams };
export type {
  IntegrationEvent,
  Snapshot,
  AuctionSearchDocumentChanged,
  NotificationRecorded,
} from "./event-schema.generated.js";
export type EventType = IntegrationEvent["eventType"];
export type Stream = (typeof streams)[EventType];
export type EventData<T extends EventType> = Extract<IntegrationEvent, { eventType: T }>["data"];

let validators: ReturnType<typeof compile> | undefined;

function compile() {
  const ajv = new Ajv({ strict: true, ownProperties: true });

  formats.default(ajv);

  return new Map(
    schema.oneOf.map((variant) => [
      variant.title,
      ajv.compile<IntegrationEvent>({ ...variant, definitions: schema.definitions }),
    ]),
  );
}

export function prepareEvents() {
  validators ??= compile();

  return validators;
}

function consistent(event: IntegrationEvent) {
  if (BigInt(event.aggregateVersion) > 9223372036854775807n) return false;

  const occurred = event.occurredAt;
  const state =
    "snapshot" in event.data
      ? event.data.snapshot
      : "document" in event.data
        ? event.data.document
        : undefined;
  if (
    state &&
    (state.startsAt >= state.endsAt ||
      (state.bidCount === 0) !== (state.currentMinor === null) ||
      (state.currentMinor !== null && BigInt(state.currentMinor) < BigInt(state.startMinor)))
  )
    return false;

  switch (event.eventType) {
    case "AuctionPublished":
    case "AuctionCancelled":
      return (
        event.data.snapshot.bidCount === 0 &&
        event.data.snapshot.status ===
          (event.eventType === "AuctionPublished" ? "PUBLISHED" : "CANCELLED")
      );
    case "AuctionClosed":
      return (
        occurred === event.data.closedAt &&
        occurred >= event.data.snapshot.endsAt &&
        (event.data.snapshot.bidCount === 0
          ? event.data.snapshot.status === "UNSOLD" && event.data.winningBidId === null
          : event.data.snapshot.status === "SOLD" && event.data.winningBidId !== null)
      );

    case "BidAccepted": {
      const { snapshot, ordinal, amountMinor, acceptedAt, previousEndsAt, bidderOrgId } =
        event.data;

      return (
        snapshot.status === "PUBLISHED" &&
        snapshot.sellerOrgId !== bidderOrgId &&
        snapshot.bidCount === ordinal &&
        snapshot.currentMinor === amountMinor &&
        occurred === acceptedAt &&
        occurred >= snapshot.startsAt &&
        occurred < previousEndsAt &&
        previousEndsAt <= snapshot.endsAt
      );
    }

    case "DealSettled":
      return occurred === event.data.settledAt && event.data.sellerOrgId !== event.data.buyerOrgId;
    case "NotificationRecorded":
      return occurred === event.data.recordedAt;
    case "AuctionSearchDocumentChanged":
      return true;
  }
}

export function validateEvent(value: unknown): IntegrationEvent {
  const type = (value as { eventType?: unknown } | null)?.eventType;
  const validate = typeof type === "string" && prepareEvents().get(type);
  if (!validate || !validate(value) || !consistent(value)) throw new Error("INVALID_EVENT");

  return value;
}

// Читатель игнорирует совместимые добавления в конверт и факты. Документ поиска
// остаётся закрытым списком полей даже при чтении старым индексатором.
function select(input: unknown, keys: string[]) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;

  const object = input as Record<string, unknown>;

  return Object.fromEntries(
    keys.filter((k) => Object.hasOwn(object, k)).map((k) => [k, object[k]]),
  );
}

export function readEvent(input: unknown) {
  if (!input || typeof input !== "object" || !("eventType" in input))
    throw new Error("INVALID_EVENT");

  const variant = schema.oneOf.find((v) => v.title === input.eventType);
  if (!variant) throw new Error("INVALID_EVENT");

  const event = select(input, variant.required) as Record<string, unknown>;
  const shape = variant.properties.data;

  if ("required" in shape && shape.required) {
    event.data = select(event.data, shape.required);
    const data = event.data;
    if (data && typeof data === "object" && "snapshot" in data)
      data.snapshot = select(data.snapshot, schema.definitions.snapshot.required);
  }

  return validateEvent(event);
}

export function routing(event: IntegrationEvent) {
  const stream = streams[event.eventType];
  const partitionKey =
    event.eventType === "NotificationRecorded" ? event.data.recipientUserId : event.auctionId;
  const businessRef =
    event.eventType === "BidAccepted"
      ? event.data.bidId
      : event.eventType === "DealSettled"
        ? event.data.dealId
        : event.eventType === "NotificationRecorded"
          ? event.data.notificationId
          : `${event.auctionId}:${event.aggregateVersion}`;

  return { stream, partitionKey, businessRef, topic: `tradeflow.${stream}.v1` };
}
