/** Параметры адаптера конкретной команды. Хранилище ничего не знает о её семантике. */
export type ReceiptPolicy = Readonly<{
  required: boolean;
  retention: 'permanent' | 'day';
}>;

export type CommandKey = Readonly<{
  actorId: string;
  orgId: string | null;
  operation: string;
  key?: string;
  fingerprint: string;
  policy: ReceiptPolicy;
}>;

export type StoredResult<T extends object = object> = { status: number; body: T };
export type CommandReceipt<T extends object = object> = StoredResult<T> & { replayed: boolean };

export class ReceiptError extends Error {
  constructor(
    readonly code: 'MISSING_IDEMPOTENCY_KEY' | 'INVALID_IDEMPOTENCY_KEY' | 'IDEMPOTENCY_CONFLICT',
    message: string,
  ) {
    super(message);
  }
}
