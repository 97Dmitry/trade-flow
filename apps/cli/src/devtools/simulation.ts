import { randomInt } from "node:crypto";
import type { INestApplicationContext } from "@nestjs/common";
import { checkSessionMemberships } from "@tradeflow/organization";
import type { Owner } from "./credit";
import { publish, terms } from "./listings";
import { presets, type Settings } from "./settings";
import { createTraders, type Bot } from "./traders";
import { compete, type Skip } from "./trading";

type Group = "company" | "bots";
type Stage = "access" | "team" | "publish" | "bid";
type Activity = {
  at: number;
  group: Group;
  lot?: { id: string; title: string };
} & ({ kind: "publish" | "bid"; amountMinor: string } | { kind: "skip"; reason: Skip });
type Run = {
  owner: Owner;
  settings: Settings;
  running: boolean;
  stopping: boolean;
  until: number;
  stage: Stage;
  failure?: Stage;
  nextLot: number;
  nextBid: number;
  priority: number;
  ready: number;
  lots: number;
  bids: number;
  companyBids: number;
  lastLot?: Awaited<ReturnType<typeof publish>>;
  counts: Map<string, number>;
  offsets: Record<Group, number>;
  events: Activity[];
  timer?: NodeJS.Timeout;
  pending?: Promise<void>;
};

export async function authorized({ sessionId, orgId }: Owner) {
  return (await checkSessionMemberships([{ sessionId, organizationId: orgId }])).get(0) === "OWNER";
}

function owns(run: Run, owner: Owner) {
  return run.owner.orgId === owner.orgId && run.owner.actorId === owner.actorId;
}

function remember(run: Run, event: Activity) {
  const last = run.events[0];
  if (
    event.kind === "skip" &&
    last?.kind === "skip" &&
    last.group === event.group &&
    last.reason === event.reason &&
    last.lot?.id === event.lot?.id
  )
    run.events.shift();

  run.events.unshift(event);
  if (run.events.length > 20) run.events.pop();
}

// Распределяем попытки по долям, чтобы случайная серия не оставляла продавца без внимания.
export function targets(run: Pick<Run, "settings" | "priority">): Group[] {
  const share = run.settings.ownerShare;
  if (share === 0) return ["bots"];
  if (share === 100) return ["company"];

  run.priority += share;
  if (run.priority < 100) return ["bots", "company"];
  run.priority -= 100;

  return ["company", "bots"];
}

function nextTime(min: number, max: number) {
  return Date.now() + randomInt(min * 1000, max * 1000 + 1);
}

// Единственный процесс локального стенда. После рестарта нет активного разрешения.
export class Simulation {
  private run?: Run;
  private readonly teams = new Map<string, Bot[]>();

  constructor(private readonly app: INestApplicationContext) {}

  status(owner: Owner) {
    const run = this.run;
    if (!run || !owns(run, owner))
      return run?.running
        ? { running: true, owned: false }
        : { running: false, failed: false, presets };

    return {
      running: run.running,
      owned: true,
      presets,
      settings: run.settings,
      ready: run.ready,
      failed: !!run.failure,
      failure: run.failure,
      until: run.until,
      lots: run.lots,
      bids: run.bids,
      companyBids: run.companyBids,
      lastLotId: run.lastLot?.id,
      events: run.events,
    };
  }

  start(owner: Owner, settings: Settings) {
    if (this.run?.running) return !this.run.stopping && owns(this.run, owner);
    this.run = {
      owner,
      settings,
      running: true,
      stopping: false,
      stage: "access",
      until: Date.now() + settings.minutes * 60000,
      nextLot: settings.publishing ? 0 : Infinity,
      nextBid: settings.bidding ? 0 : Infinity,
      ready: 0,
      priority: 100 - settings.ownerShare,
      lots: 0,
      bids: 0,
      companyBids: 0,
      offsets: { company: 0, bots: 0 },
      counts: new Map(),
      events: [],
    };
    this.schedule(this.run, 0);

    return true;
  }

  async stop(owner?: Owner) {
    const run = this.run;
    if (!run?.running) return true;
    if (owner && !owns(run, owner)) return false;
    run.stopping = true;
    clearTimeout(run.timer);
    await run.pending;
    run.running = false;

    return true;
  }

  private schedule(run: Run, ms: number) {
    if (run.stopping || !run.running) return;
    run.timer = setTimeout(() => {
      run.pending = this.tick(run).catch(() => {
        run.failure = run.stage;
        run.running = false;
      });
    }, ms);
  }

  private async active(run: Run) {
    run.stage = "access";
    if (!run.stopping && (await authorized(run.owner)) && !run.stopping && Date.now() < run.until)
      return true;

    run.running = false;

    return false;
  }

  private async bid(run: Run, bots: Bot[]) {
    for (const group of targets(run)) {
      if (!(await this.active(run))) return;
      run.stage = "bid";
      const sellers = group === "company" ? [run.owner.orgId] : bots.map((b) => b.orgId);
      const result = await compete(
        this.app,
        bots,
        sellers,
        run.settings,
        run.counts,
        run.offsets[group],
      );
      const { lot } = result;
      const at = Date.now();

      run.offsets[group] = result.next;

      if ("reason" in result) {
        remember(run, { kind: "skip", group, at, lot, reason: result.reason });
        continue;
      }

      if (result.skipped) remember(run, { kind: "skip", group, at, ...result.skipped });
      remember(run, { kind: "bid", group, at, lot, amountMinor: result.amountMinor });
      run.bids++;
      if (group === "company") run.companyBids++;
      break;
    }
  }

  private async tick(run: Run) {
    if (!(await this.active(run))) return;

    const { settings, owner } = run;
    const team = this.teams.get(owner.orgId) ?? [];

    while (team.length < settings.count) {
      run.stage = "team";
      team.push(...(await createTraders(this.app, owner, team.length, settings.count)));
      this.teams.set(owner.orgId, team);
      run.ready = team.length;
      if (!(await this.active(run))) return;
    }

    const bots = team.slice(0, settings.count);

    run.ready = bots.length;

    if (Date.now() >= run.nextLot) {
      run.stage = "publish";
      const listing = terms(settings, run.lastLot);
      const lot = await publish(this.app, bots[run.lots % bots.length], listing);

      run.lastLot = lot;
      run.lots++;
      remember(run, {
        kind: "publish",
        at: Date.now(),
        group: "bots",
        lot: { id: lot.id, title: lot.title },
        amountMinor: lot.amountMinor,
      });
      run.nextLot = nextTime(settings.lotMinSeconds, settings.lotMaxSeconds);
    }

    if (Date.now() >= run.nextBid) {
      await this.bid(run, bots);
      run.nextBid = nextTime(settings.bidMinSeconds, settings.bidMaxSeconds);
    }

    // Частота двух видов действий общая для группы. Между действиями проверяем отзыв сеанса.
    const due = Math.min(run.until, run.nextLot, run.nextBid);

    this.schedule(run, Math.max(0, Math.min(4000, due - Date.now())));
  }
}
