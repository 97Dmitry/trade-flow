import {
  Injectable,
  UnauthorizedException,
  NotFoundException,
  BadRequestException,
} from "@nestjs/common";
import { AuctionQueries, type ListAuctionsQuery } from "@tradeflow/auction";
import { ResolveSession } from "@tradeflow/identity";
import { OrganizationQueries } from "@tradeflow/organization";
import { metrics } from "@tradeflow/platform";
import type { SearchQuery } from "@tradeflow/contracts/search";
import type { AuthRequest } from "../access";
import { sessionToken } from "../auth/cookie";
import { candidates, restart, Unavailable } from "./search-client";
import { catalogCursor } from "./catalog-cursor";

function filters(input: ListAuctionsQuery): Omit<SearchQuery, "cutAt" | "continuation"> {
  const q = input.q?.trim().replace(/\s+/g, " ") || undefined;
  const { category, city, phase, minPriceMinor, maxPriceMinor, limit = 25 } = input;
  if (minPriceMinor && maxPriceMinor && BigInt(minPriceMinor) > BigInt(maxPriceMinor))
    throw new BadRequestException("Проверьте диапазон цен");

  const sort = !q && input.sort === "relevance" ? "ending_soon" : (input.sort ?? "ending_soon");

  return {
    q,
    category: category || undefined,
    city: city?.trim() || undefined,
    phase,
    minPriceMinor,
    maxPriceMinor,
    sort,
    limit,
  };
}

const count = (outcome: string) => metrics.searchOutcome.inc({ outcome });

@Injectable()
export class CatalogEngine {
  private inFlight = 0;
  private sequence = 0;

  constructor(
    private readonly auctions: AuctionQueries,
    private readonly sessions: ResolveSession,
    private readonly members: OrganizationQueries,
  ) {}

  private async authorize(req: AuthRequest) {
    const token = sessionToken(req.headers.cookie);
    const session = token && (await this.sessions.execute(token));
    if (!session || session.sessionId !== req.sessionId || session.userId !== req.user!.id)
      throw new UnauthorizedException();

    const member = await this.members.getMembership(session.userId, req.organization!.id);
    if (!member || member.role !== req.organization!.role) throw new NotFoundException();
  }

  private compare(query: SearchQuery, expected: string[], org: string) {
    this.inFlight++;
    void candidates({ ...query, preview: true }, AbortSignal.timeout(1800), org)
      .then((result) => {
        count(
          result.items.length === expected.length &&
            result.items.every((v, i) => v.id === expected[i])
            ? "shadow_equal"
            : "shadow_different",
        );
      })
      .catch(() => count("shadow_failed"))
      .finally(() => {
        this.inFlight--;
      });
  }

  private async indexed(
    query: ReturnType<typeof filters>,
    time: Date,
    req: AuthRequest,
    signal: AbortSignal,
    continuation?: string,
  ) {
    const items: Awaited<ReturnType<AuctionQueries["hydrate"]>> = [];

    for (let batch = 0; batch < 3; batch++) {
      const result = await candidates(
        { ...query, cutAt: time.toISOString(), limit: query.limit - items.length, continuation },
        signal,
        req.organization!.id,
      );

      if (result.items.length) {
        const checked = await this.auctions.hydrate(
          result.items.map((i) => i.id),
          query,
          time,
          req.user!.id,
          req.organization!,
        );

        items.push(...checked);
      }

      if (signal.aborted) throw new Unavailable();
      continuation = result.next ?? undefined;
      if (!continuation || items.length === query.limit) break;
    }

    return { items, next: continuation };
  }

  async list(input: ListAuctionsQuery & { visibleIds?: string }, req: AuthRequest) {
    const query = filters(input);

    if (input.visibleIds !== undefined) {
      const ids = input.visibleIds.split(",");
      if (input.cursor !== undefined || ids.length > 25 || new Set(ids).size !== ids.length)
        throw new BadRequestException("Передайте до 25 разных лотов без курсора");

      req.signal.throwIfAborted();
      const items = await this.auctions.hydrate(
        ids,
        query,
        await this.auctions.catalogTime(),
        req.user!.id,
        req.organization!,
      );

      await this.authorize(req);
      req.signal.throwIfAborted();

      return { items, source: "postgres", degradation: null, nextCursor: null };
    }

    const mode = process.env.CATALOG_ENGINE ?? "postgres";
    const cursor = catalogCursor(query, req);
    const previous = cursor.open(input.cursor);
    const legacy = input.cursor && !previous;
    if (previous?.source === "opensearch" && mode !== "opensearch") restart();

    const expires = previous?.expires ?? Date.now() + 60000;
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(1800)]);
    const stop = metrics.search.startTimer();
    let source = "postgres";

    try {
      const shadow =
        mode === "shadow" && !input.cursor && this.sequence++ % 20 === 0 && this.inFlight < 2;
      const useSearch = mode === "opensearch" && !legacy && previous?.source !== "postgres";
      const time = previous
        ? new Date(previous.cutAt)
        : useSearch || shadow
          ? await this.auctions.catalogTime()
          : undefined;
      let degradation = previous?.degradation ?? null;

      if (useSearch && time) {
        try {
          const { items, next } = await this.indexed(query, time, req, signal, previous?.next);

          await this.authorize(req);
          source = "opensearch";

          return {
            items,
            source,
            degradation: null,
            nextCursor: next
              ? cursor.seal({
                  source: "opensearch",
                  cutAt: time.toISOString(),
                  next,
                  expires,
                  degradation: null,
                })
              : null,
          };
        } catch (e) {
          if (!(e instanceof Unavailable)) throw e;
          if (input.cursor) restart();
          req.signal.throwIfAborted();
          degradation = e.code;
          count(degradation === "SEARCH_STALE" ? "fallback_stale" : "fallback_unavailable");
        }
      }

      const page = await this.auctions.listAuctions(
        { ...query, cursor: previous?.next ?? input.cursor },
        time,
      );
      if (mode !== "postgres" || previous) await this.authorize(req);
      if (time && shadow && this.inFlight < 2)
        this.compare(
          { ...query, cutAt: time.toISOString() },
          page.items.map((i) => i.id),
          req.organization!.id,
        );

      const nextCursor =
        page.nextCursor && time && degradation
          ? cursor.seal({
              source: "postgres",
              cutAt: time.toISOString(),
              expires,
              degradation,
              next: page.nextCursor,
            })
          : page.nextCursor;

      return { items: page.items, nextCursor, source, degradation };
    } finally {
      stop({ source });
    }
  }
}
