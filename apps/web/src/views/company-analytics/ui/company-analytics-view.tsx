"use client";
import Form from "next/form";
import { TradingSummary } from "@/widgets/trading-summary";
import { TurnoverChart } from "@/widgets/turnover-chart";
import { BidActivity } from "@/widgets/bid-activity";
import { PriceHistory } from "@/widgets/price-history";
import { ReportPeriod, utcRange } from "@/features/report-period";
import { useSession } from "@/entities/session";
import { Input, Button, Link } from "@/shared/ui";
import type { Schema } from "@/shared/api";

const uuid = "[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}";

export function CompanyAnalyticsView({
  query,
  initial,
}: {
  query: string;
  initial?: { userId: string; orgId: string; summary: Schema["AnalyticsSummary"] };
}) {
  const { user, org, href } = useSession();
  const p = new URLSearchParams(query);
  const period = utcRange(p);
  const lot = p.get("lot") ?? "";
  const summary =
    initial?.userId === user.id && initial.orgId === org.id ? initial.summary : undefined;
  const dates = period
    ? new URLSearchParams({ from: p.get("from")!, to: p.get("to")! }).toString()
    : "";

  return (
    <div className="stack">
      <div className="split">
        <div>
          <small>{org.name}</small>
          <h1 className="mb-0">Аналитика торгов</h1>
        </div>
        <Link href={href("/reports?" + dates)}>Оперативная сводка</Link>
      </div>
      <ReportPeriod query={query} orgId={org.id} />
      {period && (
        <>
          <TradingSummary period={period} initial={summary} />
          <TurnoverChart period={period} query={query} />
          <BidActivity period={period} />
          <section className="panel stack" id="history">
            <h2 className="mb-0">История цены</h2>
            <p>
              Доступна для своих лотов и торгов, в которых участвовала компания. Откройте историю в
              карточке или укажите полный номер из ссылки.
            </p>
            <Form action="/reports/analytics#history" prefetch={false} className="grid-fields">
              {["org", "from", "to", "start", "end", "side", "bucket", "groupBy"]
                .filter((k) => p.has(k))
                .map((k) => (
                  <input key={k} type="hidden" name={k} value={p.get(k)!} />
                ))}
              <label>
                Номер лота
                <Input name="lot" required pattern={uuid} defaultValue={lot} />
              </label>
              <Button type="submit" className="self-end">
                Показать историю
              </Button>
            </Form>
            {lot &&
              (new RegExp(`^${uuid}$`).test(lot) ? (
                <PriceHistory key={lot} id={lot.toLowerCase()} />
              ) : (
                <p role="alert">Проверьте номер лота.</p>
              ))}
          </section>
        </>
      )}
    </div>
  );
}
