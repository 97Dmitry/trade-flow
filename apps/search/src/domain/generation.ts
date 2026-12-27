export const alias = "tradeflow-auctions-read";

export function physical(generation: string) {
  if (!/^g[0-9]{4,6}$/.test(generation)) throw Error("INVALID_GENERATION");

  return `tradeflow-auctions-v001-${generation.slice(1).padStart(6, "0")}`;
}
