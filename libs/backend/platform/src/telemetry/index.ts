import { AsyncLocalStorage } from "node:async_hooks";
import { ROOT_CONTEXT, SpanStatusCode, trace, type Span } from "@opentelemetry/api";
import { BatchSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { pino } from "pino";

export { metrics } from "./metrics";
export { workerMetrics } from "./metrics-server";

export const log = pino({ base: undefined });

export type Operation = {
  requestId: string;
  span?: Span;
  code?: string;
  lockMs?: number;
};
export const current = new AsyncLocalStorage<Operation>();
let provider: TracerProvider | undefined;

export function startTracing(service: "api" | "worker" | "relay" | "notifications" | "search") {
  const url = process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT;
  if (!url || provider) return;
  provider = new TracerProvider({
    resource: resourceFromAttributes({ "service.name": `tradeflow-${service}` }),
    spanProcessors: [
      new BatchSpanProcessor({
        exporter: new OTLPTraceExporter({ url, timeoutMillis: 2000 }),
        scheduledDelayMillis: 1000,
      }),
    ],
  });
}

export async function stopTracing() {
  const active = provider;

  provider = undefined;
  await active?.shutdown().catch(() => log.warn({ code: "TRACE_EXPORT_FAILED" }));
}

export function begin(operation: string, requestId: string, parent?: string | null): Operation {
  if (!provider) return { requestId };

  // Внешний traceparent из HTTP не принимаем. Родитель приходит только из собственного outbox.
  const parts = parent?.match(/^00-([a-f0-9]{32})-([a-f0-9]{16})-01$/);
  const context = parts
    ? trace.setSpanContext(ROOT_CONTEXT, {
        traceId: parts[1],
        spanId: parts[2],
        traceFlags: 1,
        isRemote: true,
      })
    : ROOT_CONTEXT;
  const span = provider
    .getTracer("tradeflow")
    .startSpan(operation, { attributes: { "request.id": requestId } }, context);

  return { requestId, span };
}

export function eventContext() {
  const scope = current.getStore();
  const context = scope?.span?.spanContext();

  return {
    correlation_id: scope?.requestId ?? null,
    traceparent: context ? `00-${context.traceId}-${context.spanId}-01` : null,
  };
}

export function failure(code: string) {
  const scope = current.getStore();
  if (scope) scope.code = code;
}

export function finish(
  scope: Operation,
  operation: string,
  durationMs: number,
  extra: { status?: number; eventId?: string } = {},
) {
  const { requestId, span, code } = scope;
  if (code) span?.setStatus({ code: SpanStatusCode.ERROR, message: code });
  if (extra.status) span?.setAttribute("http.response.status_code", extra.status);
  span?.end();
  log.info({
    operation,
    requestId,
    correlationId: requestId,
    traceId: span?.spanContext().traceId,
    durationMs: Math.round(durationMs * 1000) / 1000,
    lockMs: scope.lockMs,
    outcome: code ? "error" : "ok",
    code,
    ...extra,
  });
}
