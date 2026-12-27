export function catalogLocation(query: string) {
  const p = new URLSearchParams(query);
  const text = p.get("q")?.trim().replace(/\s+/gu, " ");

  if (text) p.set("q", text);
  else {
    p.delete("q");

    if (p.get("sort")?.trim() === "relevance") {
      p.set("sort", "ending_soon");
      p.delete("cursor");
    }
  }

  return p;
}

export function catalogParams(query: string, minor: (value: string) => string | null) {
  const p = catalogLocation(query);
  const field = (key: string) => p.get(key)?.trim() || undefined;
  const phase = field("phase");
  const sort = field("sort");
  const q = field("q");
  const min = minor(field("min") ?? "");
  const max = minor(field("max") ?? "");
  if (
    (field("min") && min === null) ||
    (field("max") && max === null) ||
    (min !== null && max !== null && BigInt(min) > BigInt(max))
  )
    return null;

  return {
    cursor: field("cursor"),
    q,
    city: field("city"),
    category: field("category"),
    minPriceMinor: min ?? undefined,
    maxPriceMinor: max ?? undefined,
    phase: phase === "LIVE" || phase === "SCHEDULED" || phase === "SETTLING" ? phase : undefined,
    sort:
      sort === "price_asc" || sort === "price_desc" || sort === "newest" || sort === "relevance"
        ? sort
        : "ending_soon",
  } as const;
}
