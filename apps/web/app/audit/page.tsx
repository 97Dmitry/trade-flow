'use client';
import { useQuery } from '@tanstack/react-query';
import { useSession } from '@/shared/auth';
import { Loading, NextPage, params, Period, readPeriod, Input } from '@/shared/ui';
import { date } from '@/shared/lib/format';

export default function Audit() {
  const { api, org } = useSession(),
    p = params();
  const query = {
    ...readPeriod(),
    cursor: p.get('cursor') ?? undefined,
    action: p.get('action') || undefined,
  };
  const q = useQuery({
    queryKey: ['audit', org.id, query],
    queryFn: ({ signal }) => api('get', '/audit', { query, signal }),
  });
  return (
    <div className="stack">
      <h1 className="mb-0">Журнал действий</h1>
      <Period>
        <label>
          Код действия
          <Input name="action" defaultValue={query.action} placeholder="BID_ACCEPTED" />
        </label>
      </Period>
      {!q.data || q.error ? (
        <Loading error={q.error} />
      ) : (
        <section className="panel">
          {!q.data.items.length && <p>Нет событий за этот период</p>}
          {q.data.items.map((e) => (
            <details className="list-item" key={e.id}>
              <summary className="cursor-pointer break-words">
                <time>{date(e.createdAt)}</time> · {e.action}
              </summary>
              <p>Инициатор: {e.actorId ?? 'Система'}</p>
              {e.entityType === 'auction' ? (
                <a href={'/auctions/' + e.entityId}>Лот №{e.entityId.slice(0, 8)}</a>
              ) : (
                <p>
                  {e.entityType}: {e.entityId}
                </p>
              )}
              <pre className="overflow-auto text-sm">{JSON.stringify(e.changes, null, 2)}</pre>
            </details>
          ))}
          <NextPage cursor={q.data.nextCursor} />
        </section>
      )}
    </div>
  );
}
