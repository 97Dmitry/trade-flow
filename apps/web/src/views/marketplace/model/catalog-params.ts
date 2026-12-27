export function catalogParams(query: string, minor: (value: string) => string | null) {
  const p = new URLSearchParams(query);
  const field = (key: string) => p.get(key)?.trim() || undefined;
  const phase = field("phase");
  const sort = field("sort");
  const q = field("q")?.replace(/\s+/gu, " ");
  const min = minor(field("min") ?? "");
  const max = minor(field("max") ?? "");
  if (
    (field("min") && min === null) ||
    (field("max") && max === null) ||
    (min !== null && max !== null && BigInt(min) > BigInt(max))
  )
    return null;

  return {
    cursor: !q && sort === "relevance" ? undefined : field("cursor"),
    q,
    city: field("city"),
    category: field("category"),
    minPriceMinor: min ?? undefined,
    maxPriceMinor: max ?? undefined,
    phase: phase === "LIVE" || phase === "SCHEDULED" || phase === "SETTLING" ? phase : undefined,
    sort:
      sort === "price_asc" ||
      sort === "price_desc" ||
      sort === "newest" ||
      (sort === "relevance" && q)
        ? sort
        : "ending_soon",
  } as const;
}
