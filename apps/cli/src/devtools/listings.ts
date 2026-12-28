import { randomInt, randomUUID } from "node:crypto";
import type { INestApplicationContext } from "@nestjs/common";
import { AuctionCommands, AuctionQueries } from "@tradeflow/auction";
import type { Settings } from "./settings";
import type { Bot } from "./traders";

const goods = [
  ["electronics", "Сетевые коммутаторы на 24 порта", "шт."],
  ["equipment", "Аккумуляторные дрели в кейсах", "шт."],
  ["materials", "Берёзовая фанера 18 мм", "лист."],
  ["equipment", "Тележки для склада до 200 кг", "шт."],
  ["electronics", "Источники бесперебойного питания", "шт."],
  ["materials", "Медный кабель по 100 м", "бухт."],
  ["equipment", "Стеллажи для палет", "секц."],
  ["electronics", "Офисные мониторы 27″", "шт."],
  ["materials", "Стальной профиль 40 × 20 мм", "м"],
  ["equipment", "Насосы для систем отопления", "шт."],
  ["electronics", "Терминалы сбора данных", "компл."],
  ["materials", "Упаковочная плёнка 20 мкм", "рул."],
] as const;
const cities = [
  "Тверь",
  "Тула",
  "Омск",
  "Воронеж",
  "Уфа",
  "Пермь",
  "Казань",
  "Екатеринбург",
  "Самара",
  "Новосибирск",
];

export function terms(settings: Settings, previous?: { title: string; amountMinor: string }) {
  const choices = goods.filter(([, title]) => !previous?.title.startsWith(title));
  const [code, product, unit] = choices[randomInt(choices.length)];
  const quantity = randomInt(2, 41);
  const min = BigInt(settings.minStartMinor);
  const max = BigInt(settings.maxStartMinor);
  const precision = min % 100n === 0n && max % 100n === 0n ? 100n : 1n;
  const units = (max - min) / precision + 1n;
  let amount = min + ((units * BigInt(randomInt(1_000_000))) / 1_000_000n) * precision;

  if (amount.toString() === previous?.amountMinor && units > 1n)
    amount = amount === max ? min : amount + precision;

  const step = (amount * BigInt(randomInt(1, 5))) / 100n;
  const round = step >= 10000n ? 10000n : step >= 100n ? 100n : 1n;

  return {
    code,
    quantity,
    unit,
    title: `${product}, ${quantity} ${unit}`,
    city: cities[randomInt(cities.length)],
    startMinor: amount.toString(),
    stepMinor: ((step / round) * round).toString(),
    durationSeconds: randomInt(
      settings.minDurationMinutes * 60,
      settings.maxDurationMinutes * 60 + 1,
    ),
  };
}

export async function publish(
  app: INestApplicationContext,
  seller: Bot,
  listing: ReturnType<typeof terms>,
) {
  const commands = app.get(AuctionCommands);
  const { code, ...fields } = listing;
  const category = (await app.get(AuctionQueries).categories()).find((c) => c.code === code);
  if (!category) throw new Error("Missing demo category");

  const draft = await commands.execute(seller.actorId, seller.orgId, randomUUID(), {
    kind: "CREATE_AUCTION",
    body: {
      ...fields,
      categoryId: category.id,
      description: `${fields.title}. Цена за всю партию. Учебный лот бота, доставка не предусмотрена.`,
      startsAt: "now",
    },
  });
  if (draft.status !== 201 || !("id" in draft.body)) throw new Error("Bot draft failed");

  const { id, version } = draft.body;
  const lot = await commands.execute(seller.actorId, seller.orgId, randomUUID(), {
    kind: "PUBLISH_AUCTION",
    id,
    body: { expectedVersion: version },
  });
  if (lot.status !== 200) throw new Error("Bot publication failed");

  return { id, title: fields.title, amountMinor: fields.startMinor };
}
