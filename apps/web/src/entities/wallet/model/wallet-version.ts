function hasVersion(value: unknown): value is { version: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'version' in value &&
    typeof value.version === 'string'
  );
}

export function latestWallet(previous: unknown, next: unknown) {
  return hasVersion(previous) && hasVersion(next) && BigInt(previous.version) > BigInt(next.version)
    ? previous
    : next;
}
