import { documentOf, type SearchDocument } from "../../application/index-documents";
import { physical } from "../../domain/generation";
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

export async function reconcile(node: SearchNode, generation: string, events: unknown[]) {
  const index = physical(generation);
  const docs = new Map(
    events.map((e) => {
      const d = documentOf(e);

      return [d.auctionId, d];
    }),
  );
  if (docs.size !== events.length) throw Error("DUPLICATE_REFERENCE");
  await node.request("POST", `/${index}/_refresh`);
  let after: string | undefined;
  let visible = 0;

  for (;;) {
    const result = await node.request<Response>("POST", `/${index}/_search`, {
      size: 250,
      sort: [{ auctionId: "asc" }],
      search_after: after ? [after] : undefined,
    });
    if (result.timed_out || result._shards.failed) throw Error("INCOMPLETE_INDEX");

    for (const hit of result.hits.hits) {
      const d = docs.get(hit._id);
      if (!d || !matches(d, hit._source)) throw Error("DOCUMENT_MISMATCH");
      if (d.visible) visible++;
      docs.delete(hit._id);
      after = hit._id;
    }

    if (result.hits.hits.length < 250) break;
  }

  if (docs.size) throw Error("MISSING_DOCUMENT");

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
