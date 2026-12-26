'use client';
import { useQuery } from '@tanstack/react-query';
import { useSession } from '@/shared/auth';
import { Loading, NextPage, params, Badge, Button } from '@/shared/ui';
import { date, money, phases } from '@/shared/lib/format';

const tabs = {
  SELL: 'Мои лоты',
  LEADING: 'Лидирую',
  OUTBID: 'Перебили',
  WON: 'Выиграл',
  LOST: 'Проиграл',
};
export default function Workspace() {
  const { api, org } = useSession(),
    p = params();
  const tab = Object.hasOwn(tabs, p.get('tab') ?? '')
    ? (p.get('tab') as keyof typeof tabs)
    : 'SELL';
  const phase = Object.hasOwn(phases, p.get('phase') ?? '')
    ? (p.get('phase') as keyof typeof phases)
    : undefined;
  const query = { phase, cursor: p.get('cursor') ?? undefined };
  const q = useQuery({
    queryKey: ['workspace', org.id, tab, query],
    refetchInterval: 15000,
    queryFn: ({ signal }) =>
      tab === 'SELL'
        ? api('get', '/me/auctions', { query, signal })
        : api('get', '/me/participations', { query: { ...query, participation: tab }, signal }),
  });
  return (
    <div className="stack">
      <div className="split">
        <h1 className="mb-0">Мои лоты</h1>
        {['OWNER', 'MANAGER'].includes(org.role) && (
          <Button asChild>
            <a href="/auctions/new">＋ Создать лот</a>
          </Button>
        )}
      </div>
      <div className="split">
        <div className="subnav">
          {Object.entries(tabs).map(([v, title]) => (
            <a key={v} href={'?tab=' + v} aria-current={tab === v ? 'page' : undefined}>
              {title}
            </a>
          ))}
        </div>
        <select
          aria-label="Статус"
          value={phase ?? ''}
          onChange={(e) => location.assign(`?tab=${tab}&phase=${e.target.value}`)}
        >
          <option value="">Все статусы</option>
          {Object.entries(phases).map(([v, title]) => (
            <option key={v} value={v}>
              {title}
            </option>
          ))}
        </select>
      </div>
      {!q.data || q.error ? (
        <Loading error={q.error} />
      ) : (
        <section className="panel">
          {!q.data.items.length && <p>Здесь пока нет лотов</p>}
          {q.data.items.map((l) => (
            <div key={l.id} className="split list-item">
              <div>
                <Badge variant="outline">{phases[l.phase]}</Badge>
                <p className="my-1">
                  <a href={'/auctions/' + l.id}>{l.title}</a>
                </p>
                {l.endsAt && <time>Окончание: {date(l.endsAt)}</time>}
              </div>
              <div>
                <strong>{money(l.amountMinor)}</strong>
                {l.phase === 'SOLD' && tab !== 'LOST' && (
                  <p>
                    <a href={`/auctions/${l.id}#deal`}>Сделка →</a>
                  </p>
                )}
              </div>
            </div>
          ))}
          <NextPage cursor={q.data.nextCursor} />
        </section>
      )}
    </div>
  );
}
