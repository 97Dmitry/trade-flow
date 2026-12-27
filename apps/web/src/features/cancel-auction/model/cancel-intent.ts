export function cancelBody(value: unknown): { expectedVersion: number; reason: string } {
  if (
    !value ||
    typeof value !== "object" ||
    !("expectedVersion" in value) ||
    typeof value.expectedVersion !== "number" ||
    !Number.isSafeInteger(value.expectedVersion) ||
    value.expectedVersion < 1
  ) {
    throw new Error("Проверьте версию лота");
  }

  const reason = "reason" in value && typeof value.reason === "string" ? value.reason.trim() : "";

  if ([...reason].length < 5 || [...reason].length > 500) {
    throw new Error("Укажите причину отмены: от 5 до 500 символов");
  }

  return { expectedVersion: value.expectedVersion, reason };
}
