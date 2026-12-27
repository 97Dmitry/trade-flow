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
import type { AuthRequest } from "../access/auth-request";
import { sessionToken } from "../auth/cookie";
import { candidates } from "./search-client";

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

  private compare(query: SearchQuery, expected: string[]) {
    this.inFlight++;
    void candidates(query, AbortSignal.timeout(1800))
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

  async list(input: ListAuctionsQuery, req: AuthRequest) {
    const query = filters(input);
    const stop = metrics.search.startTimer({ source: "postgres" });

    try {
      const shadow =
        process.env.CATALOG_ENGINE === "shadow" &&
        !input.cursor &&
        this.sequence++ % 20 === 0 &&
        this.inFlight < 2;
      const time = shadow ? await this.auctions.catalogTime() : undefined;
      const page = await this.auctions.listAuctions({ ...query, cursor: input.cursor }, time);
      if (process.env.CATALOG_ENGINE === "shadow") await this.authorize(req);
      if (time && this.inFlight < 2)
        this.compare(
          { ...query, cutAt: time.toISOString() },
          page.items.map((i) => i.id),
        );

      return { ...page, source: "postgres", degradation: null };
    } finally {
      stop();
    }
  }
}
