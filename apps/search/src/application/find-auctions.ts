import type { SearchQuery, SearchResult } from "@tradeflow/contracts/search";
import type { Freshness } from "./freshness";

export type Candidates = Pick<SearchResult, "items" | "next">;
export type Lookup = (
  q: SearchQuery,
  generation: string,
  signal: AbortSignal,
  retained?: string[],
) => Promise<Candidates>;

export class FindAuctions {
  constructor(
    private readonly freshness: Freshness,
    private readonly lookup: Lookup,
    private readonly current: () => Promise<unknown>,
  ) {}

  async execute(query: SearchQuery, signal: AbortSignal): Promise<SearchResult> {
    const [{ measuredAt, freshness, generation }, active] = await Promise.all([
      this.freshness.read(),
      this.current(),
    ]);
    const gate = active as { generation?: string; retained?: string[] };
    if (gate?.generation !== generation) throw Error("SEARCH_STALE");

    signal.throwIfAborted();
    const result = await this.lookup(query, generation, signal, gate.retained);

    return { ...result, measuredAt, freshness };
  }
}
