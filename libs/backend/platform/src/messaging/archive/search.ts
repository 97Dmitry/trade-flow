import type { AuctionSearchDocumentChanged } from "@tradeflow/contracts/events";
import type { Client } from "pg";
import type { BrokerAccess } from "../kafka/client";
import { verifyGeneration } from "./generation";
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

export function verifySearch<T>(
  url: string,
  auth: BrokerAccess,
  generation: string,
  check: (expected: AuctionSearchDocumentChanged[]) => Promise<T>,
  move?: (previous: string | null) => Promise<() => Promise<void>>,
) {
  return verifyGeneration(url, auth, "search", generation, documents, check, !!move, move);
}
