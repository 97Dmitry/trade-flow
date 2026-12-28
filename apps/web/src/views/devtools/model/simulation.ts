import { z } from "zod";
import { minor } from "@/shared/lib";

const settings = z.object({
  count: z.int().min(1).max(100),
  minutes: z.int().min(1).max(30),
  bidding: z.boolean(),
  publishing: z.boolean(),
  bidMinSeconds: z.int().min(1).max(300),
  bidMaxSeconds: z.int().min(1).max(300),
  lotMinSeconds: z.int().min(5).max(900),
  lotMaxSeconds: z.int().min(5).max(900),
  minStartMinor: z.string().regex(/^[1-9]\d{2,9}$/),
  maxStartMinor: z.string().regex(/^[1-9]\d{2,9}$/),
  minDurationMinutes: z.int().min(2).max(120),
  maxDurationMinutes: z.int().min(2).max(120),
  ownerShare: z.int().min(0).max(100),
  bidsPerLot: z.int().min(1).max(30),
  maxSteps: z.int().min(1).max(5),
  maxBidMinor: z.string().regex(/^[1-9]\d{2,9}$/),
});
const presets = z.object({ calm: settings, active: settings, rush: settings });
const event = {
  at: z.int().positive(),
  group: z.enum(["company", "bots"]),
  lot: z.object({ id: z.string().uuid(), title: z.string() }).optional(),
};
const activity = z.union([
  z.object({ ...event, kind: z.enum(["bid", "publish"]), amountMinor: z.string().regex(/^\d+$/) }),
  z.object({
    ...event,
    kind: z.literal("skip"),
    reason: z.enum([
      "NO_LOTS",
      "LIMIT",
      "FUNDS",
      "CEILING",
      "CLOSED",
      "OUTBID",
      "LEADER",
      "SELLER",
    ]),
  }),
]);
const session = z.object({
  ok: z.literal(true),
  running: z.boolean(),
  owned: z.literal(true),
  presets,
  settings,
  ready: z.int().min(0).max(100),
  failed: z.boolean(),
  failure: z.enum(["access", "team", "bid", "publish"]).optional(),
  until: z.int().positive(),
  lots: z.int().nonnegative(),
  bids: z.int().nonnegative(),
  companyBids: z.int().nonnegative(),
  lastLotId: z.string().uuid().optional(),
  events: z.array(activity).max(20),
});

export const status = z.union([
  session,
  z.object({ ok: z.literal(true), running: z.literal(true), owned: z.literal(false) }),
  z.object({ ok: z.literal(true), running: z.literal(false), failed: z.literal(false), presets }),
]);
export type Settings = z.infer<typeof settings>;
export type Presets = z.infer<typeof presets>;
export type BotSession = z.infer<typeof session>;

export function readSettings(data: FormData, defaults: Settings): Settings {
  const next = { ...defaults, bidding: data.has("bidding"), publishing: data.has("publishing") };
  if (!next.bidding && !next.publishing) throw new Error("Включите ставки или публикацию лотов.");

  for (const name of Object.keys(defaults) as (keyof Settings)[]) {
    if (name === "bidding" || name === "publishing" || !data.has(name)) continue;

    const value = String(data.get(name));

    if (name === "minStartMinor" || name === "maxStartMinor" || name === "maxBidMinor") {
      const amount = minor(value);
      const bid = name === "maxBidMinor";
      if (
        !amount ||
        BigInt(amount) < 100n ||
        BigInt(amount) > (bid ? 5_000_000_000n : 1_000_000_000n)
      )
        throw new Error(
          bid ? "Предел ставки — от 1 до 50 000 000 ₽." : "Стартовая цена — от 1 до 10 000 000 ₽.",
        );
      next[name] = amount;
    } else {
      next[name] = Number(value);
    }
  }

  if (next.bidMinSeconds > next.bidMaxSeconds || next.lotMinSeconds > next.lotMaxSeconds)
    throw new Error("Минимальный интервал не может превышать максимальный.");
  if (next.minDurationMinutes > next.maxDurationMinutes)
    throw new Error("Проверьте диапазон длительности торгов.");
  if (BigInt(next.minStartMinor) > BigInt(next.maxStartMinor))
    throw new Error("Минимальная цена выше максимальной.");
  if (!settings.safeParse(next).success) throw new Error("Проверьте значения настроек.");

  return next;
}
