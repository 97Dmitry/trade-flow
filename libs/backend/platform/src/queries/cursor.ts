import { QueryError } from "./query-error";
import { isUUID } from "class-validator";
import { createHash } from "node:crypto";

export function cursorFor(
  filters: object,
  raw?: string,
  kind: "price" | "time" | "ordinal" | "rank" = "time",
) {
  const scope = createHash("sha256").update(JSON.stringify(filters)).digest("base64url");
  const encode = (value: string | Date | number, id: string) =>
    Buffer.from(
      JSON.stringify([scope, String(value instanceof Date ? value.toISOString() : value), id]),
    ).toString("base64url");
  if (raw === undefined) return { encode };

  try {
    const [tag, value, id] = JSON.parse(Buffer.from(raw, "base64url").toString());
    if (tag !== scope || typeof value !== "string" || !isUUID(id) || raw !== encode(value, id))
      throw Error();
    if (
      kind === "time"
        ? new Date(value).toISOString() !== value
        : kind === "price"
          ? !/^\d{1,15}$/.test(value)
          : kind === "rank"
            ? !/^\d{1,8}(?:\.\d{1,15})?(?:e-\d{1,2})?$/.test(value)
            : !/^[1-9]\d{0,8}$/.test(value)
    )
      throw Error();

    return { value, id, encode };
  } catch {
    throw new QueryError("INVALID_CURSOR", "Курсор не соответствует выборке");
  }
}
