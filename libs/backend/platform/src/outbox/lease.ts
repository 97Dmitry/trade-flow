import type { OutboxEntity } from "./outbox.orm-entity";

export const batchSize = 50;
export type LeasedEvent = OutboxEntity & { lease_token: string; lease_until: Date };
