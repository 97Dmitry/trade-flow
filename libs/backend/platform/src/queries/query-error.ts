export class QueryError extends Error {
  constructor(
    readonly code: 'INVALID_CURSOR' | 'VALIDATION_ERROR' | 'EXPORT_TOO_LARGE',
    message: string,
  ) {
    super(message);
  }
}
