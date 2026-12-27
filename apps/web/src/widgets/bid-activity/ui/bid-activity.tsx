import { useSession } from "@/entities/session";
import {
  ChartState,
  ReportFreshness,
  percent,
  scale,
  useActivity,
  type AnalyticsPeriod,
} from "@/entities/report";

export function BidActivity({ period }: { period: AnalyticsPeriod }) {
  const q = useActivity(useSession(), period);
  if (q.error || !q.data)
    return (
      <section className="panel">
        <h2>Активность</h2>
        <ChartState error={q.error} retry={q.refetch} />
      </section>
    );

  const { buyer, seller } = q.data.data;
  const peak = buyer.hours.reduce((n, h) => Math.max(n, h.bids), 0);
  const maxLots = seller.distribution.reduce((n, row) => Math.max(n, row.lots), 0);
  const bars = (total: number, max: number) => (
    <span style={{ width: scale(BigInt(total), BigInt(max)) }} />
  );

  return (
    <section className="panel stack">
      <h2 className="mb-0">Активность</h2>
      <div className="report-columns">
        <section className="stack">
          <h3>Покупатель · лотов: {buyer.lots}</h3>
          {!buyer.hours.length ? (
            <p>Компания не делала принятых ставок.</p>
          ) : (
            <div
              className="report-scroll"
              role="region"
              tabIndex={0}
              aria-label="Ставки покупателя"
            >
              <table>
                <caption>Собственные принятые ставки по часам UTC</caption>
                <thead>
                  <tr>
                    <th>Дата и час</th>
                    <th>Лоты</th>
                    <th>Ставки</th>
                  </tr>
                </thead>
                <tbody>
                  {buyer.hours.map((h) => (
                    <tr key={`${h.day}:${h.hour}`}>
                      <td>
                        {h.day} {String(h.hour).padStart(2, "0")}:00
                      </td>
                      <td>{h.lots}</td>
                      <td className="report-bar">
                        {h.bids}
                        {bars(h.bids, peak)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className="stack">
          <h3>Продавец · лотов со ставками: {seller.lots}</h3>
          <p>
            Ставок: {seller.bids} · Компаний: {seller.participants} · Лотов с продлением:{" "}
            {seller.extendedLots}
          </p>
          {seller.distribution.length > 0 && (
            <div
              className="report-scroll"
              role="region"
              tabIndex={0}
              aria-label="Распределение ставок"
            >
              <table>
                <caption>Ставки на лотах компании за период</caption>
                <thead>
                  <tr>
                    <th>Ставок на лот</th>
                    <th>Лоты</th>
                  </tr>
                </thead>
                <tbody>
                  {seller.distribution.map((r) => (
                    <tr key={r.bids}>
                      <td>{r.bids}</td>
                      <td className="report-bar">
                        {r.lots}
                        {bars(r.lots, maxLots)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p>
            В последние 30 секунд: <strong>{percent(seller.nearDeadlinePercent)}</strong> (
            {seller.nearDeadline} из {seller.known}). Без прежнего срока: {seller.missing}.
          </p>
          <small>
            До окончания, действовавшего перед ставкой, оставалось больше нуля и не более 30 секунд.
            Ставки без прежнего срока исключены из расчёта.
          </small>
        </section>
      </div>
      <ReportFreshness meta={q.data.meta} />
    </section>
  );
}
