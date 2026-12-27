import "server-only";
import { cookies } from "next/headers";
import { createClient } from "@tradeflow/contracts/client";
import type { Api } from "./transport";

export async function serverApi(organizationId?: string): Promise<Api | null> {
  const name = process.env.TRADEFLOW_MODE === "demo" ? "tf_demo_session" : "__Host-session_id";
  const values = (await cookies()).getAll(name);
  if (values.length !== 1 || !/^[0-9a-f]{64}$/.test(values[0].value)) return null;

  const baseUrl = process.env.API_BASE_URL;
  // Никогда не строить origin из Host, forwarded-заголовков или URL страницы.
  if (!baseUrl || !/^http:\/\/(?:api:3001|127\.0\.0\.1:\d{1,5})$/.test(baseUrl))
    throw new Error("Invalid internal API origin");

  return createClient({
    baseUrl,
    organizationId,
    headers: { Cookie: `${name}=${values[0].value}` },
    transport: fetch,
  });
}
