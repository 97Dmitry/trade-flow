import { useState } from "react";
import { useSession } from "@/entities/session";
import { ChartState, ReportFreshness, scale, usePrices } from "@/entities/report";
import { Button } from "@/shared/ui";
import { money } from "@/shared/lib/money";
import { useDateFormatter } from "@/shared/lib/date";

export function PriceHistory({ id }: { id: string }) {
  const [pages, setPages] = useState<string[]>([]);
  const date = useDateFormatter();
  const q = usePrices(useSession(), id, pages.at(-1));
  if (q.error || !q.data) return <ChartState error={q.error} retry={q.refetch} />;

  const { items, nextCursor } = q.data.data;
  const peak = BigInt(items.at(-1)?.amountMinor ?? 0);

  return (
    <div className="stack">
      {!items.length ? (
        <p>В отчёте ещё нет ставок.</p>
      ) : (
        <div className="report-scroll" role="region" aria-label="Цены лота" tabIndex={0}>
          <table>
            <caption>
              Принятые ставки за всё время торгов. Масштаб — максимальная цена на странице.
            </caption>
            <thead>
              <tr>
                <th>№</th>
                <th>Принята</th>
                <th>Новый срок</th>
                <th>Цена</th>
              </tr>
            </thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.ordinal}>
                  <td>{r.ordinal}</td>
                  <td>{date(r.acceptedAt)}</td>
                  <td>{date(r.endsAt)}</td>
                  <td className="report-bar">
                    {money(r.amountMinor)}
                    <span style={{ width: scale(BigInt(r.amountMinor), peak) }} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="row">
        {pages.length > 0 && (
          <Button variant="outline" onClick={() => setPages(pages.slice(0, -1))}>
            Назад
          </Button>
        )}
        {nextCursor && (
          <Button variant="outline" onClick={() => setPages([...pages, nextCursor])}>
            Следующие ставки
          </Button>
        )}
      </div>
      <ReportFreshness meta={q.data.meta} />
    </div>
  );
}
