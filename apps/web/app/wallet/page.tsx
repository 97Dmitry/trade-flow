'use client';
import { useQuery } from '@tanstack/react-query';
import { useSession } from '@/shared/auth';
import { Loading, NextPage, params, Period, readPeriod, Metrics } from '@/shared/ui';
import { date, money } from '@/shared/lib/format';

const kinds = {
  DEMO_CREDIT: 'Начисление',
  HOLD: 'Резерв',
  RELEASE: 'Освобождение',
  SETTLE: 'Расчёт',
};
function Entries() {
  const { api, org } = useSession(),
    p = params(),
    raw = p.get('kind');
  const kind = raw && Object.hasOwn(kinds, raw) ? (raw as keyof typeof kinds) : undefined;
  const filters = { ...readPeriod(), kind, auctionId: p.get('auctionId') || undefined };
  const query = { ...filters, cursor: p.get('cursor') ?? undefined };
  const q = useQuery({
    queryKey: ['entries', org.id, query],
    refetchInterval: 15000,
    queryFn: ({ signal }) => api('get', '/wallet/entries', { signal, query }),
  });
  return (
    <>
      <h2 className="mb-0">Выписка</h2>
      <Period download={() => api('get', '/wallet/entries.csv', { query: filters })}>
        <label>
          Операция
          <select name="kind" defaultValue={kind}>
            <option value="">Все</option>
            {Object.entries(kinds).map(([v, title]) => (
              <option value={v} key={v}>
                {title}
              </option>
            ))}
          </select>
        </label>
        {filters.auctionId && <input type="hidden" name="auctionId" value={filters.auctionId} />}
      </Period>
      {filters.auctionId && (
        <a href={'/auctions/' + filters.auctionId}>Только лот №{filters.auctionId.slice(0, 8)}</a>
      )}
      {!q.data || q.error ? (
        <Loading error={q.error} />
      ) : (
        <section className="panel">
          {q.data.items.length ? (
            q.data.items.map((e) => (
              <div className="split list-item" key={e.id}>
                <div>
                  <p>
                    {kinds[e.kind]} · {e.account === 'AVAILABLE' ? 'Доступно' : 'В резерве'}
                  </p>
                  <time>{date(e.createdAt)}</time>
                  {e.auctionId && (
                    <a href={'/auctions/' + e.auctionId}> · Лот №{e.auctionId.slice(0, 8)}</a>
                  )}
                  <p>
                    <small>Операция {e.transactionId}</small>
                  </p>
                </div>
                <strong>{money(e.signedAmountMinor)}</strong>
              </div>
            ))
          ) : (
            <p>За этот период операций нет</p>
          )}
          <NextPage cursor={q.data.nextCursor} />
        </section>
      )}
    </>
  );
}
export default function Wallet() {
  const { api, org } = useSession(),
    p = params(),
    cursor = p.get('holds') ?? undefined;
  const w = useQuery({
    queryKey: ['wallet', org.id],
    refetchInterval: 5000,
    queryFn: ({ signal }) => api('get', '/wallet', { signal }),
  });
  const h = useQuery({
    queryKey: ['holds', org.id, cursor],
    refetchInterval: 5000,
    queryFn: ({ signal }) => api('get', '/wallet/holds', { signal, query: { cursor } }),
  });
  if (!w.data || w.error) return <Loading error={w.error} />;
  return (
    <div className="stack">
      <h1 className="mb-0">Кошелёк</h1>
      <Metrics
        items={[
          ['Доступно', money(w.data.availableMinor)],
          ['В резерве', money(w.data.heldMinor)],
          ['Всего', money(w.data.totalMinor)],
        ]}
      />
      <section className="panel">
        <h2>Активные резервы</h2>
        {!h.data || h.error ? (
          <Loading error={h.error} />
        ) : h.data.items.length ? (
          h.data.items.map((r) => (
            <div className="split list-item" key={r.id}>
              <a href={'/auctions/' + r.auctionId}>Лот №{r.auctionId.slice(0, 8)}</a>
              <time>{date(r.createdAt)}</time>
              <strong>{money(r.amountMinor)}</strong>
            </div>
          ))
        ) : (
          <p>Нет активных резервов</p>
        )}
        {h.data?.nextCursor && (
          <a href={'?holds=' + encodeURIComponent(h.data.nextCursor)}>Следующие резервы →</a>
        )}
      </section>
      {org.role === 'OWNER' && <Entries />}
    </div>
  );
}
