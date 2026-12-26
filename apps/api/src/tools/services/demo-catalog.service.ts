import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { AuctionModule, AuctionQueries, AuctionService, BidService } from '../../auction';
import { TimeService, UnitOfWork } from '../../core';
import { LedgerService } from '../../ledger';
import { PasswordService } from '../../user';
import { provision } from './demo-round.service';

const listings = [
  {
    category: 'equipment',
    title: 'Сварочный полуавтомат, 220 В',
    city: 'Тула',
    price: '3480000',
    seconds: 120,
    bid: true,
  },
  {
    category: 'electronics',
    title: 'Комплект сетевых коммутаторов, 5 шт.',
    city: 'Казань',
    price: '5800000',
    seconds: 120,
  },
  {
    category: 'materials',
    title: 'Листовая сталь, 1,2 тонны',
    city: 'Челябинск',
    price: '6520000',
    seconds: 86400,
  },
  {
    category: 'transport',
    title: 'Вилочный погрузчик, 2,5 тонны',
    city: 'Самара',
    price: '95000000',
    seconds: 86400,
    scheduled: true,
  },
];

// Используем обычные команды. Короткие торги завершит запущенный worker по времени БД.
export async function catalog() {
  const app = await NestFactory.createApplicationContext(AuctionModule, {
    logger: false,
    abortOnError: false,
  });
  try {
    const commands = app.get(AuctionService);
    const categories = await app.get(AuctionQueries).categories();
    const ledger = app.get(LedgerService);
    const id = randomUUID();
    const hash = await new PasswordService().hash(randomUUID());
    const { seller, buyer, now } = await app.get(UnitOfWork).run(async (m) => ({
      seller: await provision(m, ledger, id, hash, 'seller', 'Промснаб'),
      buyer: await provision(m, ledger, id, hash, 'buyer', 'Мастерская'),
      now: await app.get(TimeService).now(m),
    }));
    const lots = [];
    for (const listing of listings) {
      const category = categories.find((c) => c.code === listing.category);
      if (!category) throw new Error('Missing catalog category');
      const draft = await commands.execute(seller.actorId, seller.orgId, randomUUID(), {
        kind: 'CREATE_AUCTION',
        body: {
          title: listing.title,
          description: `${listing.title}. Осмотр и самовывоз со склада поставщика по предварительной записи.`,
          categoryId: category.id,
          city: listing.city,
          quantity: 1,
          unit: 'лот',
          startMinor: listing.price,
          stepMinor: '50000',
          durationSeconds: listing.seconds,
          startsAt: listing.scheduled ? new Date(+now + 3600000).toISOString() : 'now',
        },
      });
      if (draft.status !== 201 || !('id' in draft.body)) throw new Error('Demo draft failed');
      const auctionId = draft.body.id;
      const published = await commands.execute(seller.actorId, seller.orgId, randomUUID(), {
        kind: 'PUBLISH_AUCTION',
        id: auctionId,
        body: { expectedVersion: draft.body.version },
      });
      if (published.status !== 200) throw new Error('Demo publish failed');
      if (listing.bid) {
        const placed = await app.get(BidService).placeBid({
          auctionId,
          actorId: buyer.actorId,
          orgId: buyer.orgId,
          amountMinor: listing.price,
          idempotencyKey: randomUUID(),
        });
        if (placed.status !== 201) throw new Error('Demo bid failed');
      }
      lots.push({ auctionId, title: listing.title });
    }
    console.log(
      JSON.stringify({ lots, instructions: 'Через две минуты worker закроет два коротких лота.' }),
    );
  } finally {
    await app.close();
  }
}
