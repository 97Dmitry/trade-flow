import Form from "next/form";
import { useSession } from "@/entities/session";
import {
  ChartState,
  ReportFreshness,
  average,
  scale,
  useTurnover,
  type AnalyticsPeriod,
} from "@/entities/report";
import { money } from "@/shared/lib";

export function TurnoverChart({ period, query }: { period: AnalyticsPeriod; query: string }) {
  const c = useSession();
  const p = new URLSearchParams(query);
  const side = p.get("side") === "sell" ? "sell" : "buy";
  const bucket = p.get("bucket") === "month" ? "month" : "day";
  const groupBy = p.get("groupBy") === "category" ? "category" : "none";
  const q = useTurnover(c, { ...period, side, bucket, groupBy });
  const rows = q.data?.data.items ?? [];
  let sum = 0n,
    peak = 0n,
    count = 0;

  for (const row of rows) {
    const value = BigInt(row.sumMinor);

    sum += value;
    count += row.count;
    if (value > peak) peak = value;
  }

  return (
    <section className="panel stack">
      <h2 className="mb-0">Динамика оборота</h2>
      <Form action="/reports/analytics" prefetch={false} className="grid-fields">
        {["org", "from", "to", "start", "end", "lot"]
          .filter((k) => p.has(k))
          .map((k) => (
            <input key={k} type="hidden" name={k} value={p.get(k)!} />
          ))}
        <label>
          Сторона
          <select name="side" defaultValue={side}>
            <option value="buy">Покупки</option>
            <option value="sell">Продажи</option>
          </select>
        </label>
        <label>
          Шаг
          <select name="bucket" defaultValue={bucket}>
            <option value="day">По дням</option>
            <option value="month">По месяцам</option>
          </select>
        </label>
        <label>
          Группировка
          <select name="groupBy" defaultValue={groupBy}>
            <option value="none">Все категории</option>
            <option value="category">По категориям</option>
          </select>
        </label>
        <button className="self-end h-9 text-primary font-semibold" type="submit">
          Показать оборот
        </button>
      </Form>
      {q.error || !q.data ? (
        <ChartState error={q.error} retry={q.refetch} />
      ) : (
        <>
          <p>
            Сделок: {count} · Средняя цена за период:{" "}
            <strong>{money(average(String(sum), count))}</strong>
          </p>
          {!rows.length ? (
            <p>Нет сделок по выбранным условиям.</p>
          ) : (
            <div
              className="report-scroll"
              tabIndex={0}
              role="region"
              aria-label="Оборот по периодам"
            >
              <table>
                <caption>Оборот по дате расчёта в UTC. Длина полосы соответствует сумме.</caption>
                <thead>
                  <tr>
                    <th>{bucket === "day" ? "День" : "Месяц"}</th>
                    {groupBy === "category" && <th>Категория</th>}
                    <th>Сделки</th>
                    <th>Оборот</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.date + ":" + r.category}>
                      <td>{bucket === "day" ? r.date : r.date.slice(0, 7)}</td>
                      {groupBy === "category" && <td>{r.category}</td>}
                      <td>{r.count}</td>
                      <td className="report-bar">
                        {money(r.sumMinor)}
                        <span style={{ width: scale(BigInt(r.sumMinor), peak) }} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <ReportFreshness meta={q.data.meta} />
        </>
      )}
    </section>
  );
}
