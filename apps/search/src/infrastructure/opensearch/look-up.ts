import type { Lookup } from "../../application";
import { metrics } from "@tradeflow/platform";
import { physical } from "../../domain";
import { currentAlias } from "./read-alias";
import { queryBody } from "./query-builder";
import { SearchFailure, type SearchNode } from "./client";

export type Hit = {
  _index: string;
  _source: { auctionId: string; versionText: string };
  sort: [number, string];
};
export type Hits = { timed_out: boolean; _shards: { failed: number }; hits: { hits: Hit[] } };
type Snapshot = { id: string; generation: string; expires: number; after?: Hit["sort"] };

function decode(raw: string): Snapshot {
  try {
    const data = JSON.parse(Buffer.from(raw, "base64url").toString()) as Snapshot;
    if (
      !data.id ||
      typeof data.id !== "string" ||
      !Number.isSafeInteger(data.expires) ||
      data.expires <= Date.now() ||
      !Array.isArray(data.after) ||
      data.after.length !== 2 ||
      !Number.isFinite(data.after[0]) ||
      typeof data.after[1] !== "string"
    )
      throw Error();
    physical(data.generation);

    return data;
  } catch {
    throw Error("SEARCH_CURSOR_EXPIRED");
  }
}

// A continuation is carried by the API's sealed cursor. The timer on the
// opening process is only for cleanup; another replica may serve a retry.
export class CatalogSnapshots {
  private readonly timers = new Map<string, { timer: NodeJS.Timeout; issued: boolean }>();
  private readonly shutdown = new AbortController();
  private readonly pending = new Set<Promise<unknown>>();
  private opening = 0;

  constructor(
    private readonly node: SearchNode,
    private readonly capacity = 128,
  ) {}

  private async track<T>(operation: Promise<T>): Promise<T> {
    this.pending.add(operation);

    try {
      return await operation;
    } finally {
      this.pending.delete(operation);
    }
  }

  private async release(id: string) {
    const entry = this.timers.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.timers.delete(id);
    metrics.pit.dec();
    if (entry.issued && this.shutdown.signal.aborted) return;

    try {
      await this.node.request(
        "DELETE",
        "/_search/point_in_time",
        { pit_id: [id] },
        AbortSignal.timeout(1000),
      );
    } catch {
      metrics.searchOutcome.inc({ outcome: "pit_cleanup_failed" });
    }
  }

  async close() {
    this.shutdown.abort(Error("SEARCH_SHUTDOWN"));
    while (this.pending.size) await Promise.allSettled(this.pending);
    await Promise.all([...this.timers.keys()].map((id) => this.release(id)));
  }

  private async open(generation: string, signal: AbortSignal): Promise<Snapshot> {
    signal.throwIfAborted();
    if (this.timers.size + this.opening >= this.capacity) throw Error("PIT_LIMIT");
    this.opening++;

    try {
      const expires = Date.now() + 60000;
      const r = await this.node.request<{ pit_id: string; _shards: { failed: number } }>(
        "POST",
        `/${physical(generation)}/_search/point_in_time?keep_alive=65s&allow_partial_pit_creation=false`,
        undefined,
        signal,
      );
      if (!r.pit_id) throw Error("INVALID_PIT");

      const id = r.pit_id;

      const timer = setTimeout(
        () => void this.track(this.release(id)),
        Math.max(0, expires - Date.now()),
      ).unref();

      this.timers.set(id, { timer, issued: false });
      metrics.pit.inc();

      if (r._shards?.failed !== 0) {
        await this.release(id);
        throw Error("PARTIAL_PIT");
      }

      return { id, expires, generation };
    } finally {
      this.opening--;
    }
  }

  readonly lookup: Lookup = (query, generation, signal, retained) =>
    this.track(
      this.read(query, generation, AbortSignal.any([signal, this.shutdown.signal]), retained),
    );

  private readonly read: Lookup = async (query, generation, signal, retained) => {
    signal.throwIfAborted();
    // Проверка _index у попаданий ничего не говорит о пустой выдаче.
    if (!query.continuation && (await currentAlias(this.node, signal)) !== physical(generation))
      throw Error("SEARCH_STALE");

    const snapshot = query.preview
      ? undefined
      : query.continuation
        ? decode(query.continuation)
        : await this.open(generation, signal);
    let keep = !!query.continuation;

    try {
      signal.throwIfAborted();
      if (
        snapshot &&
        snapshot.generation !== generation &&
        !retained?.includes(snapshot.generation)
      )
        throw Error("SEARCH_RESTART_REQUIRED");

      const body = queryBody(query);
      const result = await this.node.request<Hits>(
        "POST",
        snapshot ? "/_search" : `/${physical(generation)}/_search`,
        snapshot ? { ...body, pit: { id: snapshot.id }, search_after: snapshot.after } : body,
        signal,
      );

      signal.throwIfAborted();
      const hits = result.hits.hits;
      const index = physical(snapshot?.generation ?? generation);
      if (result.timed_out || result._shards.failed !== 0 || hits.some((h) => h._index !== index))
        throw Error("SEARCH_STALE");

      const items = hits
        .slice(0, query.limit)
        .map(({ _source }) => ({ id: _source.auctionId, version: _source.versionText }));
      let next = null;

      if (snapshot && hits.length > query.limit) {
        const after = hits[query.limit - 1].sort;
        if (
          !Array.isArray(after) ||
          after.length !== 2 ||
          !Number.isFinite(after[0]) ||
          after[1] !== items.at(-1)?.id
        )
          throw Error("INVALID_SORT");
        next = Buffer.from(JSON.stringify({ ...snapshot, after })).toString("base64url");
        if (next.length > 2800) throw Error("PIT_TOO_LARGE");

        if (!query.continuation) {
          const entry = this.timers.get(snapshot.id);
          if (!entry || snapshot.expires <= Date.now()) throw Error("SEARCH_CURSOR_EXPIRED");
          entry.issued = true;
        }

        keep = true;
      }

      return { items, next };
    } catch (e) {
      if (
        query.continuation &&
        e instanceof SearchFailure &&
        (e.status === 404 || e.message.includes("search_context_missing"))
      )
        throw Error("SEARCH_CURSOR_EXPIRED");
      throw e;
    } finally {
      if (snapshot && !keep) void this.track(this.release(snapshot.id));
    }
  };
}
