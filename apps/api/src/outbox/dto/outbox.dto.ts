export interface OutboxEventInputDTO {
  stream: string;
  aggregateId: string;
  version: number | string;
  payload: Record<string, unknown>;
  occurredAt?: Date;
}
