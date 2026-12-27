import { createHash } from "node:crypto";

/** Формат v1. Изменение порядка или состава полей ломает повтор уже принятых команд. */
export function fingerprint(method: string, path: string, body: object) {
  const canonical = JSON.stringify([method, path, body], (_, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]]),
        )
      : value,
  );

  return createHash("sha256").update(canonical).digest("hex");
}
