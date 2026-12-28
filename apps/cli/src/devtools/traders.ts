import { randomInt, randomUUID } from "node:crypto";
import type { INestApplicationContext } from "@nestjs/common";
import { hashPassword, lockDemoSession } from "@tradeflow/identity/cli";
import { lockMembership } from "@tradeflow/organization";
import { UnitOfWork } from "@tradeflow/platform";
import { provision } from "../commands";
import type { Owner } from "./credit";

export type Bot = { actorId: string; orgId: string; interest: string; extraSteps: number };
const interests = ["equipment", "electronics", "materials"];
const names = [
  "Исток",
  "Меридиан",
  "Полюс",
  "Атлас",
  "Транзит",
  "Орбита",
  "Парус",
  "Сплав",
  "Каскад",
  "Маяк",
];
const budgets = ["5000000000", "1750000000", "350000000", "80000000", "25000000", "170000000"];

// Небольшие транзакции ограничивают время удержания блокировок и задержку остановки.
export async function createTraders(
  app: INestApplicationContext,
  owner: Owner,
  from: number,
  count: number,
) {
  const password = await hashPassword(randomUUID());

  return app.get(UnitOfWork).run(async (m) => {
    await lockDemoSession(m, owner.sessionId, owner.actorId);
    await lockMembership(m, owner.actorId, owner.orgId, ["OWNER"]);
    const bots: Bot[] = [];

    for (let i = from; i < Math.min(count, from + 10); i++) {
      const name = `${names[i % names.length]} ${i + 1}`;
      const { orgId, actorId } = await provision(
        m,
        app,
        randomUUID(),
        password,
        "bot",
        `Бот · ${name}`,
        budgets[i % budgets.length],
      );

      bots.push({
        orgId,
        actorId,
        interest: interests[randomInt(interests.length)],
        extraSteps: randomInt(5),
      });
    }

    return bots;
  });
}
