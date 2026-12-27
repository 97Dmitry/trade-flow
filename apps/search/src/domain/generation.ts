export const alias = "tradeflow-auctions-read";

export function physical(generation: string) {
  if (!/^g(?:\d{4}|[1-9]\d{4,5})$/.test(generation)) throw Error("INVALID_GENERATION");

  return `tradeflow-auctions-v001-${generation.slice(1).padStart(6, "0")}`;
}
