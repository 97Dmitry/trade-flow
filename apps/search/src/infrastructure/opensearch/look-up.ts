import type { Lookup } from "../../application/find-auctions";
import { alias, physical } from "../../domain/generation";
import { queryBody } from "./query-builder";
import type { SearchNode } from "./client";

export type Hit = {
  _index: string;
  _source: { auctionId: string; versionText: string };
  sort: [number, string];
};
export type Hits = { timed_out: boolean; _shards: { failed: number }; hits: { hits: Hit[] } };

export function lookup(node: SearchNode): Lookup {
  return async (query, generation, signal) => {
    if (query.continuation) throw Error("SEARCH_CURSOR_EXPIRED");

    const result = await node.request<Hits>("POST", `/${alias}/_search`, queryBody(query), signal);
    if (
      result.timed_out ||
      result._shards.failed ||
      result.hits.hits.some((h) => h._index !== physical(generation))
    )
      throw Error("SEARCH_STALE");

    return {
      items: result.hits.hits
        .slice(0, query.limit)
        .map(({ _source }) => ({ id: _source.auctionId, version: _source.versionText })),
      next: null,
    };
  };
}
