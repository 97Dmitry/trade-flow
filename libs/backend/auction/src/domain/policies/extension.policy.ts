const extensionWindowMs = 30_000;

export function extendedDeadline(endsAt: number, hardEndsAt: number, now: number): number {
  return Math.min(hardEndsAt, Math.max(endsAt, now + extensionWindowMs));
}
