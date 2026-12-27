import { createHash } from "node:crypto";
import { SignJWT } from "jose";
import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import {
  validQuery,
  validResult,
  type SearchQuery,
  type SearchError,
} from "@tradeflow/contracts/search";

export class Unavailable extends Error {
  constructor(readonly code: "SEARCH_UNAVAILABLE" | "SEARCH_STALE" = "SEARCH_UNAVAILABLE") {
    super(code);
  }
}

export function restart(
  code: "SEARCH_CURSOR_EXPIRED" | "SEARCH_RESTART_REQUIRED" = "SEARCH_RESTART_REQUIRED",
): never {
  throw new ConflictException({ code, message: "Обновите список с прежними фильтрами" });
}

export async function candidates(query: SearchQuery, signal: AbortSignal, org: string) {
  const body = JSON.stringify(query);
  if (!validQuery(JSON.parse(body))) throw new BadRequestException("Недопустимые условия поиска");

  const token = await new SignJWT({
    org,
    operation: "catalog",
    digest: createHash("sha256").update(body).digest("hex"),
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("tradeflow-api")
    .setSubject("catalog")
    .setAudience("search")
    .setIssuedAt()
    .setExpirationTime("20s")
    .sign(new TextEncoder().encode(process.env.SEARCH_API_KEY));
  const response = await fetch(new URL("/internal/v1/auctions/search", process.env.SEARCH_URL), {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body,
    signal,
    redirect: "error",
  }).catch(() => {
    throw new Unavailable();
  });
  if (response.status === 401 || response.status === 403) throw new ForbiddenException();
  if (response.status === 400 || response.status === 422)
    throw new BadRequestException("Недопустимые условия поиска");

  const data: unknown = await response.json().catch(() => null);
  const code = (data as SearchError | null)?.code;
  if (response.status === 409) restart(code === "SEARCH_CURSOR_EXPIRED" ? code : undefined);
  if (!response.ok || !validResult(data) || data.items.length > query.limit)
    throw new Unavailable(code === "SEARCH_STALE" ? code : undefined);

  return data;
}
