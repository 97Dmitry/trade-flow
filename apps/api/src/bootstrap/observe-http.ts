import type { FastifyInstance, FastifyRequest } from "fastify";
import { begin, current, finish, metrics, stopTracing, type Operation } from "@tradeflow/platform";

export function observeHttp(server: FastifyInstance) {
  const requests = new WeakMap<FastifyRequest, { operation: string; scope: Operation }>();

  server.addHook("onRequest", (req, reply, next) => {
    const operation = req.routeOptions.url ? `${req.method} ${req.routeOptions.url}` : "unmatched";
    const scope = begin(operation, req.id);

    requests.set(req, { operation, scope });
    reply.header("X-Request-Id", req.id);
    current.run(scope, next);
  });
  server.addHook("onResponse", async (req, reply) => {
    const request = requests.get(req);
    if (!request) return;

    const { scope, operation } = request;
    const status = reply.statusCode;

    metrics.http.observe({ operation, status }, reply.elapsedTime / 1000);

    if (status >= 400) {
      scope.code ??= `HTTP_${status}`;
      metrics.failures.inc({ code: scope.code });
    }

    if (reply.hasHeader("Idempotency-Replayed")) metrics.replays.inc();
    finish(scope, operation, reply.elapsedTime, { status });
    requests.delete(req);
  });
  server.addHook("onClose", async () => stopTracing());
}
