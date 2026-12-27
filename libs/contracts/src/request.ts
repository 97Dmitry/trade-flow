import type { paths, components } from "../api.js";
import { ApiError } from "./errors.js";

export type Schema = components["schemas"];
type Verb = "get" | "post" | "patch" | "delete";
type Route<M extends Verb> = {
  [P in keyof paths]: M extends keyof paths[P] ? P : never;
}[keyof paths];
type Operation<P extends keyof paths, M extends Verb> = M extends keyof paths[P]
  ? paths[P][M]
  : never;
type Json<T> = T extends { content: { "application/json": infer V } }
  ? V
  : T extends { content: { "text/csv": string } }
    ? string
    : never;
type Result<T> = T extends { responses: infer R } ? Json<R[Extract<keyof R, 200 | 201>]> : never;
type RequestKey<T> = T extends { parameters: { header: infer H } }
  ? H extends { "Idempotency-Key": string }
    ? { key: string }
    : "Idempotency-Key" extends keyof H
      ? { key?: string }
      : { key?: never }
  : { key?: never };
type RequestOptions<T> = T extends { parameters: infer Args }
  ? { signal?: AbortSignal } & RequestKey<T> &
      (T extends {
        parameters: { path: infer P extends Record<string, string> };
      }
        ? { params: P }
        : { params?: never }) &
      ("query" extends keyof Args ? { query?: Args["query"] } : { query?: never }) &
      (T extends { requestBody: infer B } ? { body: Json<B> } : { body?: never })
  : never;

export type ClientContext = {
  /** Доверенный origin API или origin текущей вкладки. */
  baseUrl: string;
  transport: (url: URL, init: RequestInit) => Promise<Response>;
  organizationId?: string;
  csrfToken?: string;
  /** Только для серверного чтения. Не передавайте входящие заголовки целиком. */
  headers?: { Cookie: string };
};

export function createClient({
  baseUrl,
  transport,
  organizationId,
  csrfToken,
  headers: forwarded,
}: ClientContext) {
  const origin = new URL(baseUrl);
  if (!["https:", "http:"].includes(origin.protocol) || origin.href !== `${origin.origin}/`)
    throw new TypeError("Ожидается origin API");

  const cookie = forwarded?.Cookie;
  if (
    forwarded !== undefined &&
    (!forwarded ||
      Object.keys(forwarded).length !== 1 ||
      !Object.hasOwn(forwarded, "Cookie") ||
      typeof cookie !== "string" ||
      !/^(?:__Host-session_id|tf_demo_session)=[0-9a-f]{64}$/.test(cookie))
  )
    throw new TypeError("Недопустимые заголовки SSR");

  return async function request<M extends Verb, P extends Route<M>>(
    method: M,
    path: P,
    options: RequestOptions<Operation<P, M>>,
  ): Promise<Result<Operation<P, M>>> {
    if (cookie && method !== "get") throw new TypeError("SSR разрешает только чтение");
    if (Object.hasOwn(options, "headers")) throw new TypeError("Заголовки задаются в контексте");

    const url = new URL(
      "/api/v1" +
        path.replace(/\{(\w+)\}/g, (_, key) => {
          const params: Record<string, string> = { ...options.params };
          if (!params[key] || params[key] === "." || params[key] === "..")
            throw new TypeError("Недопустимый параметр пути");

          return encodeURIComponent(params[key]);
        }),
      origin,
    );
    for (const [k, v] of Object.entries(options.query ?? {}))
      if (v !== undefined) url.searchParams.set(k, String(v));
    const headers = new Headers();
    if (cookie) headers.set("Cookie", cookie);
    if (organizationId) headers.set("X-Organization-Id", organizationId);
    if (method !== "get" && csrfToken) headers.set("X-CSRF-Token", csrfToken);
    if (options.key) headers.set("Idempotency-Key", options.key);
    if (options.body !== undefined) headers.set("Content-Type", "application/json");

    const response = await transport(url, {
      method: method.toUpperCase(),
      headers,
      signal: options.signal,
      credentials: "same-origin",
      mode: "same-origin",
      redirect: "error",
      cache: "no-store",
      body: JSON.stringify(options.body),
    });
    if (response.ok && response.headers.get("content-type")?.startsWith("text/csv"))
      return (await response.text()) as Result<Operation<P, M>>;

    const data = await response.json();
    if (!response.ok) throw new ApiError(response.status, data);

    return data;
  };
}
