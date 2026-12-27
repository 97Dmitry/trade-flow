import { setTimeout as delay } from "node:timers/promises";
import { metrics, ProjectionConflict } from "@tradeflow/platform";
import { bulkBody, type SearchDocument } from "../../application/index-documents";
import { physical } from "../../domain/generation";
import { SearchFailure, type SearchNode } from "./client";

type Result = { items: { index: { status: number; _id?: string } }[] };
const count = (outcome: string) => metrics.searchOutcome.inc({ outcome });

export class BulkWriter {
  private readonly index: string;

  constructor(
    private readonly client: SearchNode,
    generation: string,
  ) {
    this.index = physical(generation);
  }

  async write(docs: SearchDocument[]) {
    let pending = docs;

    for (let attempt = 0; pending.length; attempt++) {
      if (attempt >= 4) throw Error("BULK_RETRY_EXHAUSTED");

      if (attempt) {
        count("retry");
        await delay(80 * 2 ** attempt);
      }

      let result: Result;

      try {
        result = await this.client.request<Result>(
          "POST",
          `/${this.index}/_bulk`,
          bulkBody(pending),
        );
      } catch (e) {
        if (e instanceof SearchFailure && (!e.status || e.status === 429 || e.status >= 500))
          continue;
        throw e;
      }

      if (result.items?.length !== pending.length) throw Error("BULK_INCOMPLETE");

      const retry: SearchDocument[] = [];

      for (const [
        i,
        {
          index: { status, _id },
        },
      ] of result.items.entries()) {
        const doc = pending[i];
        if (_id !== undefined && _id !== doc.auctionId) throw Error("BULK_MISALIGNED");
        if (status === 200 || status === 201) continue;

        if (status === 409) {
          const { _source: stored } = await this.client.request<{ _source: SearchDocument }>(
            "GET",
            `/${this.index}/_doc/${doc.auctionId}`,
          );

          if (BigInt(stored.versionText) > BigInt(doc.versionText)) {
            count("older");
            continue;
          }

          if (stored.versionText === doc.versionText && stored.contentHash === doc.contentHash) {
            count("duplicate");
            continue;
          }

          count("conflict");
          throw new ProjectionConflict("VERSION_COLLISION");
        }

        if (status === 429 || status >= 500) {
          retry.push(doc);
          continue;
        }

        if (status === 400) throw new ProjectionConflict("DOCUMENT_REJECTED");
        throw Error(`BULK_FAILED_${status}`);
      }

      if (retry.length && retry.length < pending.length) count("partial");
      pending = retry;
    }
  }
}
