import type { SearchQuery, SearchResult } from "@tradeflow/contracts/search";
import type { Freshness } from "./freshness";

export type Candidates = Pick<SearchResult, "items" | "next">;
export type Lookup = (
  q: SearchQuery,
  generation: string,
  signal: AbortSignal,
) => Promise<Candidates>;

export class FindAuctions {
  constructor(
    private readonly freshness: Freshness,
    private readonly lookup: Lookup,
  ) {}

  async execute(query: SearchQuery, signal: AbortSignal): Promise<SearchResult> {
    const { measuredAt, freshness, generation } = await this.freshness.read();

    signal.throwIfAborted();
    const result = await this.lookup(query, generation, signal);

    return { ...result, measuredAt, freshness };
  }
}
