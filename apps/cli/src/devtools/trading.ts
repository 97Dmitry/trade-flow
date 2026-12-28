import { randomInt, randomUUID } from "node:crypto";
import type { INestApplicationContext } from "@nestjs/common";
import {
  AuctionNotFound,
  AuctionRejection,
  InsufficientFunds,
  PlaceBidHandler,
} from "@tradeflow/auction";
import { liveDemoLots } from "@tradeflow/auction/cli";
import { demoBalances } from "@tradeflow/ledger/cli";
import { UnitOfWork } from "@tradeflow/platform";
import type { Settings } from "./settings";
import type { Bot } from "./traders";

type Lot = Awaited<ReturnType<typeof liveDemoLots>>["lots"][number];
export type Skip =
  | "NO_LOTS"
  | "LIMIT"
  | "FUNDS"
  | "CEILING"
  | "CLOSED"
  | "OUTBID"
  | "LEADER"
  | "SELLER";
type Decision = { buyer: Bot; amountMinor: string } | { reason: Skip };
export type Miss = { lot: { id: string; title: string }; reason: Skip };
export type BidResult = {
  next: number;
  lot?: { id: string; title: string };
} & ({ reason: Skip } | { amountMinor: string; skipped?: Miss });

function chooseBuyer(
  lot: Lot,
  bots: Bot[],
  funds: Map<string, bigint>,
  settings: Settings,
): Decision {
  const cap = BigInt(settings.maxBidMinor);
  if (!lot.minimum || BigInt(lot.minimum) > cap) return { reason: "CEILING" };

  const minimum = BigInt(lot.minimum);
  const step = BigInt(lot.step);
  const candidates: Bot[] = [];
  let reason: Skip = "SELLER";

  for (const bot of bots) {
    if (bot.orgId === lot.seller) continue;

    if (bot.orgId === lot.leader) {
      if (reason === "SELLER") reason = "LEADER";
      continue;
    }

    if (funds.get(bot.orgId)! < minimum) {
      reason = "FUNDS";
      continue;
    }

    candidates.push(bot);
    if (bot.interest === lot.category) candidates.push(bot, bot);
  }

  if (!candidates.length) return { reason };

  const buyer = candidates[randomInt(candidates.length)];
  const extra = Math.min(
    settings.maxSteps - 1,
    buyer.extraSteps + (buyer.interest === lot.category ? 1 : 0),
  );
  let amount = minimum + step * BigInt(randomInt(extra + 1));

  while (amount > cap || amount > funds.get(buyer.orgId)!) amount -= step;

  return { buyer, amountMinor: amount.toString() };
}

function refusal(error: unknown): Skip {
  if (error instanceof InsufficientFunds) return "FUNDS";
  if (error instanceof AuctionNotFound) return "CLOSED";

  if (error instanceof AuctionRejection) {
    switch (error.code) {
      case "BID_TOO_LOW":
        return "OUTBID";
      case "BIDDING_CLOSED":
      case "NOT_STARTED":
        return "CLOSED";
      case "ALREADY_LEADING":
        return "LEADER";
      case "PRICE_LIMIT_REACHED":
        return "CEILING";
      case "OWN_AUCTION":
        return "SELLER";
    }
  }

  throw error;
}

// Два запроса на всю группу. Снимок нужен только для планирования, деньги блокирует обычная команда.
export async function compete(
  app: INestApplicationContext,
  bots: Bot[],
  sellers: string[],
  settings: Settings,
  counts: Map<string, number>,
  offset = 0,
): Promise<BidResult> {
  const { next, lots, funds } = await app.get(UnitOfWork).snapshot(async (m) => {
    const page = await liveDemoLots(m, sellers, offset);
    const funds = page.lots.length
      ? await demoBalances(
          m,
          bots.map((bot) => bot.orgId),
        )
      : new Map<string, bigint>();

    return { ...page, funds };
  });

  const bids = (lot: Lot) => counts.get(lot.id) ?? 0;
  const choices = lots.filter((lot) => bids(lot) < settings.bidsPerLot);
  if (!choices.length) return { next, reason: lots.length ? "LIMIT" : "NO_LOTS" };
  choices.sort((a, b) => bids(a) - bids(b));
  let skip: Miss | undefined;

  for (const candidate of choices) {
    const lot = { id: candidate.id, title: candidate.title };
    const decision = chooseBuyer(candidate, bots, funds, settings);

    if ("reason" in decision) {
      skip ??= { lot, reason: decision.reason };
      continue;
    }

    const { buyer, amountMinor } = decision;

    try {
      const result = await app.get(PlaceBidHandler).placeBid({
        auctionId: lot.id,
        actorId: buyer.actorId,
        orgId: buyer.orgId,
        idempotencyKey: randomUUID(),
        amountMinor,
      });
      if (result.status !== 201) throw new Error("Unexpected bid response");
    } catch (error) {
      return { next, lot, reason: refusal(error) };
    }

    counts.set(lot.id, bids(candidate) + 1);

    return { next, lot, amountMinor, skipped: skip };
  }

  return { next, ...skip! };
}
