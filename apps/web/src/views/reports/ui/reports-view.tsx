"use client";
import { exportReport } from "@/features/export-report";
import { useSummary } from "@/entities/report";
import { useSession } from "@/entities/session";
import { ApiError } from "@/shared/api";
import { Link, Loading, Period, Metrics } from "@/shared/ui";
import { money, readPeriod } from "@/shared/lib";

export function ReportsView({ query }: { query: string }) {
  const { api, user, org, href } = useSession();
  const period = readPeriod(new URLSearchParams(query));
  const q = useSummary(api, user.id, org.id, period);
  if (q.error instanceof ApiError && [403, 404].includes(q.error.status))
    return (
      <div className="stack">
        <h1>Отчёт недоступен</h1>
        <Link href={href("/market")}>Перейти в каталог</Link>
      </div>
    );

  const r = q.error ? undefined : q.data;

  return (
    <div className="stack">
      <h1 className="mb-0">Отчёты</h1>
      <Period
        path="/reports"
        query={query}
        orgId={org.id}
        download={() => exportReport(api, period)}
      />
      {!r ? (
        <Loading error={q.error} />
      ) : (
        <>
          <Metrics
            items={[
              [`Покупки · ${r.purchases.count}`, money(r.purchases.sumMinor)],
              [`Продажи · ${r.sales.count}`, money(r.sales.sumMinor)],
              ["Доля побед", r.winRatePercent === null ? "Нет данных" : `${r.winRatePercent} %`],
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
