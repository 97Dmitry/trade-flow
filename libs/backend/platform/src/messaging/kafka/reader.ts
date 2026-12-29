import { setTimeout as delay } from "node:timers/promises";
import type { Message } from "@platformatic/kafka";
import { Pool } from "pg";
import { readEvent, routing, type IntegrationEvent } from "@tradeflow/contracts/events";
import { channels, kafkaAdmin, kafkaConsumer, kafkaProducer, type BrokerAccess } from "./client";
import { identifier, preserve, ProjectionConflict, type Reason, type Stream } from "./quarantine";
import { partitionVector, groupLag, pendingRecords } from "./positions";
import { log, metrics } from "../../telemetry";
import type { ProjectionClient } from "./control";

export type EventSource = {
  topic: string;
  partition: number;
  offset: bigint;
  recovery: boolean;
  correlationId?: string;
  traceparent?: string;
};
type Effect = (event: IntegrationEvent, source: EventSource) => Promise<void>;

export class ProjectionReader {
  private readonly routes = new Map<string, { stream: Stream; recovery: boolean }>();
  private readonly db?: Pool;
  private readonly control?: ProjectionClient;
  private readonly sender;

  constructor(
    url: string | ProjectionClient,
    private readonly auth: BrokerAccess,
    private readonly group: string,
    streams: Stream[],
  ) {
    if (
      !streams.length ||
      (typeof url === "string"
        ? new URL(url).username !== `tf_${auth.username}`
        : auth.username !== "search") ||
      !group.startsWith(`tf.local.${auth.username}.`)
    )
      throw Error("Invalid subscriber");

    for (const stream of streams) {
      const { owner, topic, recovery } = channels(stream);
      if (owner !== auth.username) throw Error("Stream not permitted");
      this.routes.set(topic, { stream, recovery: false });
      this.routes.set(recovery, { stream, recovery: true });
    }

    if (typeof url === "string") {
      this.db = new Pool({
        connectionString: url,
        max: 4,
        connectionTimeoutMillis: 3500,
        statement_timeout: 6000,
      });
      this.db.on("error", () => log.warn({ code: "RECOVERY_DB_UNAVAILABLE" }));
    } else this.control = url;
    this.sender = kafkaProducer(auth);
  }

  async sendPointer(
    stream: Stream,
    message: Message,
    topicId: string,
    caseId: string,
    reason: Reason,
  ) {
    const { dlq } = channels(stream);
    const key = message.key?.toString();
    const result = await this.sender.send({
      messages: [
        {
          topic: dlq,
          key: Buffer.from(key && identifier.test(key) ? key : caseId),
          value: Buffer.from(
            JSON.stringify({
              caseId,
              group: this.group,
              topicId,
              topic: message.topic,
              partition: message.partition,
              offset: String(message.offset),
              reason,
            }),
          ),
        },
      ],
    });
    if (!result.offsets?.length) throw Error("Missing DLQ ack");
  }

  private async processMessage(message: Message, topicId: string, effect: Effect) {
    const route = this.routes.get(message.topic);
    if (!route) throw Error("Unknown route");

    const { stream, recovery } = route;
    let id: string | null = null;
    let reason: Reason = "INVALID_EVENT";
    let caseId: string | undefined;
    let record: IntegrationEvent | undefined;

    try {
      const body = JSON.parse(message.value.toString());

      if (recovery) {
        if (typeof body.group !== "string" || !identifier.test(body.caseId))
          throw Error("Invalid recovery");
        if (body.group !== this.group) return;
        caseId = body.caseId;
      }

      const input = recovery ? body.event : body;
      if (typeof input?.eventId === "string" && identifier.test(input.eventId)) id = input.eventId;

      const candidate = readEvent(input);
      const target = routing(candidate);
      if (target.stream !== stream || target.partitionKey !== message.key?.toString())
        reason = "WRONG_CHANNEL";
      else record = candidate;
    } catch {
      /* Данные и текст исключения хранятся только в защищённом контуре. */
    }

    if (record) {
      const headers = new Map(message.headerEntries.map(([k, v]) => [k.toString(), v?.toString()]));
      const correlation = headers.get("correlationId");
      const parent = headers.get("traceparent");

      try {
        await effect(record, {
          topic: message.topic,
          partition: message.partition,
          offset: message.offset,
          recovery,
          correlationId: correlation && identifier.test(correlation) ? correlation : undefined,
          traceparent:
            parent && /^00-[a-f0-9]{32}-[a-f0-9]{16}-0[01]$/.test(parent) ? parent : undefined,
        });

        if (caseId) {
          if (this.control) {
            await this.control.post("applied", { caseId, eventId: record.eventId });

            return;
          }

          const result = await this.db!.query(
            `
              UPDATE quarantine_cases
              SET applied_at = COALESCE(applied_at, clock_timestamp())
              WHERE case_id = $1
                AND event_id = $2
                AND group_name = $3
            `,
            [caseId, record.eventId, this.group],
          );
          if (!result.rowCount) throw Error("Missing case");
        }

        return;
      } catch (error) {
        if (!(error instanceof ProjectionConflict)) throw error;
        reason = "CONFLICT";
      }
    }

    if (this.control) {
      const bytes = (v: Buffer | null | undefined) => v?.toString("base64") ?? null;

      await this.control.post("store", {
        topic: message.topic,
        partition: message.partition,
        offset: String(message.offset),
        key: bytes(message.key),
        value: bytes(message.value),
        headers: message.headerEntries.map(([k, v]) => [bytes(k), bytes(v)]),
        reason,
      });

      return;
    }

    const incident = await preserve(this.db!, this.group, stream, topicId, message, reason, id);

    if (!incident.announced) {
      await this.sendPointer(stream, message, topicId, incident.caseId, incident.reason);
      await this.db!.query(
        "UPDATE quarantine_cases SET dlq_at = clock_timestamp() WHERE case_id = $1",
        [incident.caseId],
      );
      metrics.quarantine.inc({ consumer: this.auth.username, reason: incident.reason });
    }
  }

  async run(effect: Effect, stop: AbortSignal) {
    const admin = kafkaAdmin(this.auth);
    const consumer = kafkaConsumer(this.auth, this.group);
    const topics = [...this.routes.keys()];
    const operation = this.auth.username;
    const labels = { consumer: operation };
    const joined = (value: number) => metrics.joined.set(labels, value);

    const sample = (value: string | null) => {
      metrics.groupLag.set(labels, value === null ? NaN : Number(value));
      metrics.observeTask(operation, "lag", value !== null);
    };

    let timer: NodeJS.Timeout | undefined;
    const controller = new AbortController();
    const signal = AbortSignal.any([stop, controller.signal]);
    const tails = new Map<string, Promise<void>>();

    // Lag is sampled off the commit path. Never overlap slow admin calls or
    // publish an old generation's result after the reader has stopped.
    const measure = async () => {
      let records: string | null = null;

      try {
        const end = await partitionVector(admin, topics);
        if (!signal.aborted) records = pendingRecords(await groupLag(admin, this.group, end));
      } catch {
        // No measurement on transport failure, even if the last value was zero.
      }

      if (!signal.aborted) {
        sample(records);
        timer = setTimeout(measure, 10000).unref();
      }
    };

    joined(0);
    consumer.on("consumer:group:join", () => joined(1));
    consumer.on("consumer:group:leave", () => joined(0));
    consumer.on("consumer:heartbeat:end", () => metrics.observeTask(operation, "cycle", true));
    consumer.on("consumer:heartbeat:error", () => metrics.observeTask(operation, "cycle", false));

    try {
      const vector = await partitionVector(admin, topics);
      const ids = new Map(vector.map((p) => [p.topic, p.id]));
      const current = await groupLag(admin, this.group, vector);
      const records = pendingRecords(current);

      sample(records);
      if (records === null) throw Error("RANGE_LOST");

      const stream = await consumer.consume({
        topics,
        mode: "committed",
        fallbackMode: "earliest",
        keepPositionsOnRebalance: false,
        autocommit: false,
        highWaterMark: 32,
        maxWaitTime: 300,
      });
      if (process.env.METRICS_TOKEN) timer = setTimeout(measure, 10000).unref();

      let inflight = 0;

      const revoke = () => {
        joined(0);
        if (inflight) controller.abort(Error("ASSIGNMENT_REVOKED"));
      };

      consumer.on("consumer:group:lost", revoke);
      consumer.on("consumer:group:rebalance", revoke);
      consumer.on("consumer:group:rejoin", revoke);
      consumer.on("consumer:group:commit:skipped", revoke);
      stream.on("topicDeleted", () => controller.abort(Error("TOPIC_RECREATED")));
      stream.on("offsetRecovered", () => controller.abort(Error("RANGE_LOST")));
      stream.on("error", () => {
        metrics.observeTask(operation, "read", false);
        controller.abort(Error("FETCH_FAILED"));
      });
      stream.on("close", () => controller.abort(Error("STREAM_CLOSED")));
      stream.on("data", (message) => {
        if (signal.aborted) return;
        metrics.observeTask(operation, "read", true);
        const key = `${message.topic}:${message.partition}`;
        const epoch = consumer.generationId;
        if (++inflight >= 128) stream.pause();

        // Каждая цепочка содержит только сообщения одной партиции, в порядке
        // чтения. Ошибка приостанавливает её до подтверждения эффекта и позиции.
        const task = (tails.get(key) ?? Promise.resolve())
          .then(async () => {
            let backoff = 100;

            while (!signal.aborted) {
              if (epoch !== consumer.generationId) return revoke();

              let action: "write" | "commit" = "write";

              try {
                await this.processMessage(message, ids.get(message.topic)!, effect);
                metrics.observeTask(operation, action, true);
                if (signal.aborted || epoch !== consumer.generationId) return revoke();
                action = "commit";

                if (this.control) {
                  await this.control.post("progress", {
                    positions: [
                      {
                        topic: message.topic,
                        partition: message.partition,
                        offset: String(message.offset),
                        end: String(message.offset + 1n),
                      },
                    ],
                  });
                  if (signal.aborted || epoch !== consumer.generationId) return revoke();
                }

                await message.commit();
                metrics.observeTask(operation, action, true);

                return;
              } catch {
                metrics.observeTask(operation, action, false);
                metrics.consumerRetries.inc({ consumer: this.auth.username });
                await delay(backoff, undefined, { signal }).catch(() => {});
                backoff = Math.min(5000, backoff * 2);
              }
            }
          })
          .finally(() => {
            if (tails.get(key) === task) tails.delete(key);
            if (--inflight === 64 && !signal.aborted) stream.resume();
          });

        tails.set(key, task);
      });
      if (!signal.aborted)
        await new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        );
      stream.pause();
      if (!stop.aborted) throw signal.reason;
    } finally {
      controller.abort();
      clearTimeout(timer);
      joined(0);
      metrics.groupLag.set(labels, NaN);
      await Promise.allSettled(tails.values());
      await Promise.allSettled([
        consumer.close(true),
        this.sender.close(true),
        admin.close(),
        this.db?.end(),
      ]);
    }
  }
}
