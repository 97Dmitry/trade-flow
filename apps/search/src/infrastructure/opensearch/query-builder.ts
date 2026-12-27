import type { SearchQuery } from "@tradeflow/contracts/search";
import { analyzeCodes } from "../../domain";

export function queryBody({
  q,
  category,
  city,
  minPriceMinor,
  maxPriceMinor,
  phase,
  cutAt,
  sort,
  limit,
}: SearchQuery) {
  const filter: object[] = [{ term: { visible: true } }, { term: { status: "PUBLISHED" } }];
  if (category) filter.push({ term: { categoryCode: category } });
  if (city)
    filter.push({ wildcard: { city: `*${city.toLowerCase().replace(/[\\*?]/g, "\\$&")}*` } });
  if (minPriceMinor || maxPriceMinor)
    filter.push({ range: { effectiveMinor: { gte: minPriceMinor, lte: maxPriceMinor } } });
  if (phase === "SCHEDULED") filter.push({ range: { startsAt: { gt: cutAt } } });
  if (phase === "LIVE")
    filter.push({ range: { startsAt: { lte: cutAt } } }, { range: { endsAt: { gt: cutAt } } });
  if (phase === "SETTLING") filter.push({ range: { endsAt: { lte: cutAt } } });

  const must: object[] = [];
  const should: object[] = [];

  if (q) {
    const { keys, rest } = analyzeCodes(q);

    if (keys.length) {
      must.push({ constant_score: { filter: { terms: { modelKeys: keys } }, boost: 40 } });
      should.push({ match_phrase: { title: { query: keys.at(-1), boost: 3 } } });

      // При запросе только по коду разрешаем равенство в пользу самого товара.
      // Комплектующие остаются в выдаче; явный запрос учитывает слова покупателя.
      if (!rest && sort === "relevance") {
        const accessory = { match: { title: "аксессуар крепление кронштейн чехол запчасть" } };

        should.push({
          constant_score: { filter: { bool: { must_not: [accessory] } }, boost: 1 },
        });
      }
    }

    if (rest) {
      must.push({
        multi_match: {
          query: rest,
          type: "cross_fields",
          fields: ["title^3", "description"],
          operator: "and",
        },
      });
      should.push({ match_phrase: { title: { query: rest, boost: 6 } } });
    }
  }

  const key =
    sort === "relevance"
      ? "_score"
      : sort.startsWith("price_")
        ? "effectiveMinor"
        : sort === "newest"
          ? "publishedAt"
          : "endsAt";
  const descending = sort === "price_desc" || sort === "newest";

  return {
    size: limit + 1,
    track_total_hits: false,
    _source: ["auctionId", "versionText"],
    query: { bool: { filter, must, should } },
    sort: [
      { [key]: descending || key === "_score" ? "desc" : "asc" },
      { auctionId: descending ? "desc" : "asc" },
    ],
  };
}
