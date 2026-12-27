import { documentOf, type SearchDocument } from "../../application";
import { physical } from "../../domain";
import type { SearchNode } from "./client";

// Source integers for amounts are bounded by the 15 digit minor-unit contract.
// Compare strings; the external version is always read from versionText.
function matches(expected: SearchDocument, stored: Record<string, unknown>) {
  const keys = Object.keys(stored);

  return (
    keys.length === Object.keys(expected).length &&
    Object.entries(expected).every(([key, value]) =>
      ["startMinor", "currentMinor", "effectiveMinor"].includes(key) && value !== null
        ? String(stored[key]) === value
        : JSON.stringify(stored[key]) === JSON.stringify(value),
    )
  );
}

type Response = {
  timed_out: boolean;
  _shards: { failed: number };
  hits: { hits: { _id: string; _source: Record<string, unknown> }[] };
};

export function confirmDocuments(pairs: unknown[]) {
  for (const pair of pairs) {
    if (!Array.isArray(pair) || pair.length !== 2 || !matches(documentOf(pair[0]), pair[1]))
      throw Error("DOCUMENT_MISMATCH");
  }

  return pairs.length;
}

export async function reconcile(
  node: SearchNode,
  generation: string,
  events: unknown[],
  live = false,
) {
  const index = physical(generation);

  await node.request("POST", `/${index}/_refresh`);
  if (!live) return scan(node, generation, events);

  const { pit_id, _shards } = await node.request<{ pit_id: string; _shards: { failed: number } }>(
    "POST",
    `/${index}/_search/point_in_time?keep_alive=60s&allow_partial_pit_creation=false`,
  );
  if (!pit_id) throw Error("INCOMPLETE_INDEX");

  try {
    if (_shards.failed) throw Error("INCOMPLETE_INDEX");

    return await scan(node, generation, events, pit_id);
  } finally {
    await node.request("DELETE", "/_search/point_in_time", { pit_id: [pit_id] });
  }
}

async function scan(node: SearchNode, generation: string, events: unknown[], pit?: string) {
  const index = physical(generation);
  const docs = new Map(
    events.map((e) => {
      const d = documentOf(e);

      return [d.auctionId, d];
    }),
  );
  if (docs.size !== events.length) throw Error("DUPLICATE_REFERENCE");

  const advanced: Record<string, unknown>[] = [];
  let after: string | undefined;
  let visible = 0;

  for (;;) {
    const result = await node.request<Response>("POST", pit ? "/_search" : `/${index}/_search`, {
      ...(pit ? { pit: { id: pit } } : {}),
      size: 250,
      sort: [{ auctionId: "asc" }],
      search_after: after ? [after] : undefined,
    });
    if (result.timed_out || result._shards.failed) throw Error("INCOMPLETE_INDEX");

    for (const hit of result.hits.hits) {
      const d = docs.get(hit._id);
      const version = hit._source.versionText;
      if (hit._id !== hit._source.auctionId || (after && after >= hit._id))
        throw Error("DOCUMENT_MISMATCH");
      if (
        pit &&
        typeof version === "string" &&
        /^[1-9]\d*$/.test(version) &&
        (!d || BigInt(version) > BigInt(d.versionText))
      ) {
        advanced.push(hit._source);
      } else if (!d || !matches(d, hit._source)) throw Error("DOCUMENT_MISMATCH");
      if (hit._source.visible === true) visible++;
      docs.delete(hit._id);
      after = hit._id;
    }

    if (result.hits.hits.length < 250) break;
  }

  if (docs.size) throw Error("MISSING_DOCUMENT");

  if (pit) {
    const count = await node.request<Response & { hits: { total: { value: number } } }>(
      "POST",
      "/_search",
      {
        pit: { id: pit },
        size: 0,
        track_total_hits: true,
        query: {
          bool: { filter: [{ term: { visible: true } }, { term: { status: "PUBLISHED" } }] },
        },
      },
    );
    if (count.timed_out || count._shards.failed || count.hits.total.value !== visible)
      throw Error("VISIBLE_COUNT_MISMATCH");

    return { generation, documents: events.length, visible, advanced };
  }

  const count = await node.request<{ count: number; _shards: { failed: number } }>(
    "POST",
    `/${index}/_count`,
    {
      query: { bool: { filter: [{ term: { visible: true } }, { term: { status: "PUBLISHED" } }] } },
    },
  );
  if (count._shards.failed || count.count !== visible) throw Error("VISIBLE_COUNT_MISMATCH");

  return { generation, documents: events.length, visible };
}
