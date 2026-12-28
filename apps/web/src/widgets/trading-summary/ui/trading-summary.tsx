import { useSession } from "@/entities/session";
import {
  ChartState,
  ReportFreshness,
  percent,
  useAnalytics,
  type AnalyticsPeriod,
} from "@/entities/report";
import type { Schema } from "@/shared/api";
import { money } from "@/shared/lib";
import { Metrics } from "@/shared/ui";

export function TradingSummary({
  period,
  initial,
}: {
  period: AnalyticsPeriod;
  initial?: Schema["AnalyticsSummary"];
}) {
  const q = useAnalytics(useSession(), period, initial);
  if (q.error || !q.data) return <ChartState error={q.error} retry={q.refetch} />;

  const { data: d, meta } = q.data;

  return (
    <section className="stack" aria-label="Итоги торгов" data-testid="analytics-summary">
      <Metrics
        items={[
          [`Покупки · ${d.purchases.count}`, money(d.purchases.sumMinor)],
          [`Продажи · ${d.sales.count}`, money(d.sales.sumMinor)],
          [
            d.winRatePercent === null
              ? "Доля побед"
              : `Победы · ${d.wonLots} из ${d.participatedSoldLots}`,
            percent(d.winRatePercent),
          ],
        ]}
      />
      {d.winRateStatus === "none" && <p>Нет участия в проданных лотах за выбранный период.</p>}
      {d.winRateStatus === "incomplete" && <p>Недостаточно данных для расчёта доли побед.</p>}
      {!d.purchases.count && !d.sales.count && (
        <p>За выбранный период у компании нет завершённых сделок.</p>
      )}
      <small>
        Доля побед учитывает проданные лоты, в которых компания сделала хотя бы одну ставку, в том
        числе до начала периода.
      </small>
      <ReportFreshness meta={meta} />
    </section>
  );
}
