'use client';
import { useQuery } from '@tanstack/react-query';
import { useSession } from '@/shared/auth';
import { Loading, NextPage, params, useAction, Button } from '@/shared/ui';
import { date } from '@/shared/lib/format';
const labels: Record<string, string> = {
  OUTBID: 'Вашу ставку перебили',
  SOLD: 'Лот продан',
  LOST: 'Победил другой участник',
  WON: 'Вы выиграли торги',
  UNSOLD: 'Торги завершены без ставок',
};
export default function Notifications() {
  const { api, org, user } = useSession(),
    p = params(),
    action = useAction();
  const query = { unread: p.get('unread') === 'true', cursor: p.get('cursor') ?? undefined };
  const q = useQuery({
    queryKey: ['notifications', org.id, user.id, query],
    refetchInterval: 5000,
    queryFn: ({ signal }) => api('get', '/notifications', { signal, query }),
  });
  return (
    <div className="stack">
      <h1 className="mb-0">Уведомления</h1>
      <div className="subnav">
        <a href="/notifications" aria-current={!query.unread ? 'page' : undefined}>
          Все
        </a>
        <a href="?unread=true" aria-current={query.unread ? 'page' : undefined}>
          Непрочитанные
        </a>
      </div>
      {action.feedback}
      {!q.data || q.error ? (
        <Loading error={q.error} />
      ) : (
        <section className="panel">
          {!q.data.items.length && <p>Новых уведомлений нет</p>}
          {q.data.items.map((n) => (
            <div className="list-item split" key={n.id}>
              <div>
                <p>
                  {!n.readAt && '● '}
                  {labels[n.kind] ?? n.kind}
                </p>
                <time>{date(n.createdAt)}</time>
                {n.resourceId && <a href={'/auctions/' + n.resourceId}> · Открыть лот</a>}
              </div>
              {!n.readAt && (
                <Button
                  variant="outline"
                  disabled={action.busy}
                  onClick={() =>
                    action.run(async () => {
                      await api('patch', '/notifications/{id}/read', { params: { id: n.id } });
                      await q.refetch();
                    })
                  }
                >
                  Прочитано
                </Button>
              )}
            </div>
          ))}
          <NextPage cursor={q.data.nextCursor} />
        </section>
      )}
    </div>
  );
}
