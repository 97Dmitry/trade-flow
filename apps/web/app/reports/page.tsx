'use client';
import { useQuery } from '@tanstack/react-query';
import { useSession } from '@/shared/auth';
import { Loading, Period, readPeriod, Metrics } from '@/shared/ui';
import { money } from '@/shared/lib/format';

export default function Reports() {
  const { api, org } = useSession(),
    query = readPeriod();
  const q = useQuery({
    queryKey: ['report', org.id, query],
    queryFn: ({ signal }) => api('get', '/reports/summary', { signal, query }),
  });
  const r = q.data;
  return (
    <div className="stack">
      <h1 className="mb-0">Отчёты</h1>
      <Period download={() => api('get', '/reports/summary.csv', { query })} />
      {!r || q.error ? (
        <Loading error={q.error} />
      ) : (
        <>
          <Metrics
            items={[
              [`Покупки · ${r.purchases.count}`, money(r.purchases.sumMinor)],
              [`Продажи · ${r.sales.count}`, money(r.sales.sumMinor)],
              ['Доля побед', r.winRatePercent === null ? 'Нет данных' : `${r.winRatePercent} %`],
            ]}
          />
          <small>
            В расчёт входят проданные за период лоты. Доля побед рассчитана по лотам, в которых ваша
            компания делала ставки.
          </small>
          <p className="panel">
            В резерве сейчас: <strong>{money(r.activeHoldsMinor)}</strong>
          </p>
        </>
      )}
    </div>
  );
}
