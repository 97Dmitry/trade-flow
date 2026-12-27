import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { AuthRequest } from "../access/auth-request";
import { restart } from "./search-client";

type Cursor = {
  source: "opensearch" | "postgres";
  cutAt: string;
  expires: number;
  next: string;
  degradation: "SEARCH_STALE" | "SEARCH_UNAVAILABLE" | null;
};
const prefix = "c1.";

export function catalogCursor(query: object, req: AuthRequest) {
  const { sessionId, user, organization } = req;
  const scope = Buffer.from(
    JSON.stringify([prefix, sessionId, user!.id, organization!.id, organization!.role, query]),
  );

  const key = () => {
    const secret = process.env.SEARCH_CURSOR_KEY;
    if (!secret || secret.length < 32) restart();

    return createHash("sha256").update(secret).digest();
  };

  function seal(value: Cursor) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key(), nonce);

    cipher.setAAD(scope);
    const raw = Buffer.concat([
      nonce,
      cipher.update(JSON.stringify(value)),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    const result = prefix + raw.toString("base64url");
    if (result.length > 4096) restart();

    return result;
  }

  function open(raw?: string): Cursor | undefined {
    if (!raw || !raw.startsWith(prefix)) return;

    let value: Cursor;

    try {
      const data = Buffer.from(raw.slice(prefix.length), "base64url");
      if (data.length < 29 || prefix + data.toString("base64url") !== raw) throw Error();

      const decipher = createDecipheriv("aes-256-gcm", key(), data.subarray(0, 12));

      decipher.setAAD(scope);
      decipher.setAuthTag(data.subarray(-16));
      value = JSON.parse(
        Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]).toString(),
      );
    } catch {
      restart();
    }

    if (value.expires <= Date.now()) restart("SEARCH_CURSOR_EXPIRED");

    return value;
  }

  return { open, seal };
}
