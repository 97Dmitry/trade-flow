export function publishBody(value: unknown): { expectedVersion: number } {
  if (
    !value ||
    typeof value !== "object" ||
    !("expectedVersion" in value) ||
    typeof value.expectedVersion !== "number" ||
    !Number.isSafeInteger(value.expectedVersion) ||
    value.expectedVersion < 1
  ) {
    throw new Error("Проверьте версию черновика");
  }

  return { expectedVersion: value.expectedVersion };
}
