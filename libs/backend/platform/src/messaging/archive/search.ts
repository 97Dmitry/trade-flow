import type { AuctionSearchDocumentChanged } from "@tradeflow/contracts/events";
import type { Client } from "pg";
import type { BrokerAccess } from "../kafka";
import { verifyGeneration } from "./generation";
import type { Replacement } from "./replacement";
import type { SearchSwitch } from "./search-switch";
import { readPage } from "./legacy";

async function documents(db: Client) {
  const expected: AuctionSearchDocumentChanged[] = [];
  let cursor: string | null = null;

  for (;;) {
    const part = await readPage(db, cursor, 250);
    if (!part.lots.length) return expected;

    const docs = part.events.filter((e) => e.eventType === "AuctionSearchDocumentChanged");
    const versions = new Map(docs.map((e) => [e.auctionId, e.aggregateVersion]));
    if (
      docs.length !== part.lots.length ||
      part.lots.some((lot) => versions.get(lot.id) !== lot.version)
    )
      throw Error("SEARCH_SNAPSHOT_INCOMPLETE");
    expected.push(...docs);
    cursor = part.lots.at(-1)!.id;
  }
}

type Verification = {
  generation: string;
  documents: number;
  visible: number;
  advanced?: Record<string, unknown>[];
};

// Сверяем перешагнувшие снимок версии именно с неизменяемым фактом этой
// версии. Дочернее приложение получает только документы, без доступа к PG.
async function confirmAdvanced(
  db: Client,
  advanced: Record<string, unknown>[],
  compare: (pairs: unknown[]) => Promise<number>,
) {
  if (!advanced.length) return;

  const { rows } = await db.query(
    `
    SELECT e.payload, r.ordinality::int AS i
    FROM unnest($1::uuid[], $2::bigint[]) WITH ORDINALITY AS r(id, version, ordinality)
    JOIN integration_events e
      ON e.aggregate_id = r.id
      AND e.aggregate_version = r.version
      AND e.stream = 'search-documents'
    ORDER BY r.ordinality
  `,
    [advanced.map((d) => d.auctionId), advanced.map((d) => d.versionText)],
  );
  if (rows.length !== advanced.length || rows.some((r, i) => r.i !== i + 1))
    throw Error("MISSING_DOCUMENT_EVENT");

  const matched = await compare(rows.map((r, i) => [r.payload, advanced[i]]));
  if (matched !== rows.length) throw Error("DOCUMENT_MISMATCH");
}

export function verifySearch(
  url: string,
  auth: BrokerAccess,
  generation: string,
  check: (expected: AuctionSearchDocumentChanged[]) => Promise<Verification>,
  move?: SearchSwitch,
  compare?: (pairs: unknown[]) => Promise<number>,
  request?: Replacement,
) {
  return verifyGeneration(
    url,
    auth,
    "search",
    generation,
    documents,
    async (expected, db) => {
      const result = await check(expected);
      if (result.generation !== generation || result.documents !== expected.length)
        throw Error("DOCUMENT_MISMATCH");
      if (!compare) return result;
      if (!Array.isArray(result.advanced)) throw Error("MISSING_DOCUMENT_EVENT");
      await confirmAdvanced(db, result.advanced, compare);

      return {
        generation,
        documents: result.documents,
        visible: result.visible,
        advanced: result.advanced.length,
      };
    },
    !!move,
    move,
    !!compare,
    request,
  );
}
