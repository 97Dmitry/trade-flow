import { phases } from "@/entities/auction";
import type { Api } from "@/shared/api";

export const tabs = {
  SELL: "Мои лоты",
  LEADING: "Лидирую",
  OUTBID: "Перебили",
  WON: "Выиграл",
  LOST: "Проиграл",
};

export function workspace(api: Api, query: string) {
  const p = new URLSearchParams(query);
  const tab = Object.hasOwn(tabs, p.get("tab") ?? "")
    ? (p.get("tab") as keyof typeof tabs)
    : "SELL";
  const phase = Object.hasOwn(phases, p.get("phase") ?? "")
    ? (p.get("phase") as keyof typeof phases)
    : undefined;
  const filters = { phase, cursor: p.get("cursor") ?? undefined };

  return {
    tab,
    filters,
    load: (signal?: AbortSignal) =>
      tab === "SELL"
        ? api("get", "/me/auctions", { query: filters, signal })
        : api("get", "/me/participations", { query: { ...filters, participation: tab }, signal }),
  };
}
