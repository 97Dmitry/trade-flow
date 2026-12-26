'use client';
import { use, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Schema } from '@/shared/api';
import { useSession } from '@/shared/auth';
import { Loading, useAction, Badge, Button } from '@/shared/ui';
import { date, money, phases } from '@/shared/lib/format';
import { clock } from './model/snapshot';
import { useTrading } from './model/use-trading';
import { BidPanel } from './bid-panel';
import { SellerPanel } from './seller-panel';

function History({ card }: { card: Schema['Card'] }) {
  const { api } = useSession(),
    action = useAction();
  const [older, setOlder] = useState<Schema['Card']['bids']>();
  const cursor = older ? older.nextCursor : card.bids.nextCursor;
  const items = [...card.bids.items, ...(older?.items ?? [])];
  return (
    <section className="panel">
      <h2>История ставок · {card.bidCount}</h2>
      {items.length ? (
        <table>
          <thead>
            <tr>
              <th>Время</th>
              <th>Участник</th>
              <th>Ставка</th>
            </tr>
          </thead>
          <tbody>
            {items.map((b) => (
              <tr key={b.id}>
                <td>
                  <time>{date(b.acceptedAt)}</time>
                </td>
                <td>{b.isMine ? 'Ваша компания' : b.alias}</td>
                <td className="amount font-semibold">{money(b.amountMinor)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>Ставок пока нет</p>
      )}
      {cursor && (
        <Button
          variant="outline"
          disabled={action.busy}
          onClick={() =>
            action.run(async () => {
              const next = await api('get', '/auctions/{id}/bids', {
                params: { id: card.id },
                query: { cursor },
              });
              setOlder({ ...next, items: [...(older?.items ?? []), ...next.items] });
            })
          }
        >
          Более ранние ставки
        </Button>
      )}
      {action.feedback}
    </section>
  );
}
function Deal({ id }: { id: string }) {
  const { api, org } = useSession();
  const q = useQuery({
    queryKey: ['deal', org.id, id],
    queryFn: ({ signal }) =>
      api('get', '/deals/{auctionId}', { params: { auctionId: id }, signal }),
  });
  if (!q.data || q.error) return <Loading error={q.error} />;
  return (
    <div id="deal" className="stack">
      <p>
        Контрагент: <strong>{q.data.counterparty}</strong>
      </p>
      <time>Расчёт: {date(q.data.settledAt)}</time>
      {q.data.transactionId && <a href={'/wallet?auctionId=' + id}>Проводки по сделке →</a>}
    </div>
  );
}
export default function Auction({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { snapshot, error, refresh, connection, seconds } = useTrading(id);
  if (!snapshot) return <Loading error={error} />;
  const { card } = snapshot;
  const delayed = !!error || connection === 'offline',
    disabled = delayed || seconds === 0;
  const price =
    card.phase === 'SOLD' ? 'Итоговая цена' : card.bidCount ? 'Текущая цена' : 'Стартовая цена';
  const phase =
    seconds === 0
      ? card.phase === 'SCHEDULED'
        ? 'Уточняем начало'
        : 'Подводим итоги'
      : phases[card.phase];
  const extended = card.initialEndsAt && card.endsAt && card.endsAt > card.initialEndsAt;
  return (
    <div className="trade">
      <section>
        <div className="row mb-3">
          <a href="/market">← Торги</a>
          <small>Лот №{id.slice(0, 8)}</small>
          <Badge variant="secondary">{card.category ?? 'Без категории'}</Badge>
        </div>
        <h1 className="mb-3">{card.title}</h1>
        <p>
          {card.sellerName} · {card.city} · {card.quantity} {card.unit}
        </p>
      </section>
      <aside className="panel stack">
        <div className="split">
          <Badge variant={card.phase === 'LIVE' ? 'secondary' : 'outline'}>{phase}</Badge>
          <span className="sync">
            {
              {
                connecting: 'Подключение…',
                live: '● В эфире',
                polling: '↻ Опрос каждые 3 с',
                offline: '⚠ Нет сети',
              }[connection]
            }
          </span>
        </div>
        <div className="trade-head stack">
          <div aria-live="polite">
            <small>{price}</small>
            <p className="price" data-testid="price">
              {money(card.amountMinor)}
            </p>
          </div>
          {seconds !== null && (
            <div>
              <div className="split">
                <small>{card.phase === 'SCHEDULED' ? 'До начала' : 'До конца торгов'}</small>
                <strong className="text-xl">{clock(seconds)}</strong>
              </div>
              <time>{date(card.phase === 'SCHEDULED' ? card.startsAt : card.endsAt)}</time>
            </div>
          )}
        </div>
        {delayed && (
          <p role="alert">
            ⚠ Последнее обновление: {date(card.serverTime)}.{' '}
            <button onClick={refresh}>Повторить</button>
          </p>
        )}
        {extended && card.phase === 'LIVE' && (
          <p className="warning" role="status">
            Торги продлены ставкой до {date(card.endsAt)}
          </p>
        )}
        {card.phase === 'SOLD' && (
          <p className="success" role="status">
            {card.participation === 'WON'
              ? '✓ Вы выиграли'
              : card.participation === 'LOST'
                ? 'Победил другой участник'
                : '✓ Лот продан'}
          </p>
        )}
        {card.phase === 'CANCELLED' && <p>Причина отмены: {card.cancellationReason}</p>}
        {card.isSeller ? (
          <SellerPanel card={card} refresh={refresh} disabled={disabled} />
        ) : (
          <BidPanel snapshot={snapshot} refresh={refresh} disabled={disabled} />
        )}
        {card.phase === 'SOLD' && (card.participation === 'WON' || card.isSeller) && (
          <Deal id={id} />
        )}
      </aside>
      <div className="stack">
        <section className="panel stack">
          <h2 className="mb-0">О партии</h2>
          <p className="whitespace-pre-line">{card.description || 'Описание не заполнено'}</p>
          <dl className="grid-fields">
            <div>
              <dt>Стартовая цена</dt>
              <dd>{money(card.startMinor)}</dd>
            </div>
            <div>
              <dt>Шаг ставки</dt>
              <dd>{money(card.stepMinor)}</dd>
            </div>
            <div>
              <dt>Начало</dt>
              <dd>{date(card.startsAt)}</dd>
            </div>
            <div>
              <dt>Продолжительность</dt>
              <dd>{card.durationSeconds ?? '—'} с</dd>
            </div>
          </dl>
        </section>
        <History key={card.version} card={card} />
      </div>
    </div>
  );
}
