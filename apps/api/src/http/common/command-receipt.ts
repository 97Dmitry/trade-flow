import type { FastifyReply } from "fastify";
import { failure } from "@tradeflow/platform";

export function receipt(
  reply: FastifyReply,
  result: { status: number; body: object; replayed: boolean },
) {
  reply.status(result.status);
  if (result.status >= 400 && "code" in result.body) failure(String(result.body.code));
  if (result.replayed) reply.header("Idempotency-Replayed", "true");

  return result.body;
}
