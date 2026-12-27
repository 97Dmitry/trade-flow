import type { Schema } from "@/shared/api";

export function remaining(
  { card, synchronizedAt }: { card: Schema["Card"]; synchronizedAt: number },
  now: number,
) {
  const until = card.phase === "SCHEDULED" ? card.startsAt : card.endsAt;
  if (!until || !["SCHEDULED", "LIVE"].includes(card.phase)) return null;

  return Math.max(
    0,
    Math.ceil((Date.parse(until) - Date.parse(card.serverTime) - (now - synchronizedAt)) / 1000),
  );
}

export function clock(seconds: number) {
  const hours = Math.floor(seconds / 3600);

  return [hours, Math.floor(seconds / 60) % 60, seconds % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}
