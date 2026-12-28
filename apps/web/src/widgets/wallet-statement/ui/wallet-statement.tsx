"use client";
import { exportStatement } from "@/features/export-statement";
import { useSession } from "@/entities/session";
import { useEntries } from "@/entities/wallet";
import { Link, Loading, NextPage, Period } from "@/shared/ui";
import { money, readPeriod } from "@/shared/lib";
import { useDateFormatter } from "@/shared/lib/client";

const kinds = {
  DEMO_CREDIT: "Начисление",
  HOLD: "Резерв",
  RELEASE: "Освобождение",
  SETTLE: "Расчёт",
};

export function WalletStatement({ query }: { query: string }) {
  const date = useDateFormatter();
  const session = useSession();
  const { api, org, href } = session,
    p = new URLSearchParams(query),
    raw = p.get("kind");
  const kind = raw && Object.hasOwn(kinds, raw) ? (raw as keyof typeof kinds) : undefined;
  const filters = { ...readPeriod(p), kind, auctionId: p.get("auctionId") || undefined };
  const q = useEntries(session, { ...filters, cursor: p.get("cursor") ?? undefined });

  return (
    <>
      <h2 className="mb-0">Выписка</h2>
      <Period
        path="/wallet"
        query={query}
        orgId={org.id}
        download={() => exportStatement(api, filters)}
      >
        <label>
          Операция
          <select name="kind" defaultValue={kind}>
            <option value="">Все</option>
            {Object.entries(kinds).map(([v, title]) => (
              <option value={v} key={v}>
                {title}
              </option>
            ))}
          </select>
        </label>
        {filters.auctionId && <input type="hidden" name="auctionId" value={filters.auctionId} />}
      </Period>
      {filters.auctionId && (
        <Link href={href("/auctions/" + encodeURIComponent(filters.auctionId))}>
          Только лот №{filters.auctionId.slice(0, 8)}
        </Link>
      )}
      {!q.data || q.error ? (
        <Loading error={q.error} />
      ) : (
        <section className="panel">
          {q.data.items.length ? (
            q.data.items.map((e) => (
              <div className="split list-item" key={e.id}>
                <div>
                  <p>
                    {kinds[e.kind]} · {e.account === "AVAILABLE" ? "Доступно" : "В резерве"}
                  </p>
                  <time>{date(e.createdAt)}</time>
                  {e.auctionId && (
                    <Link href={href("/auctions/" + e.auctionId)}>
                      {" "}
                      · Лот №{e.auctionId.slice(0, 8)}
                    </Link>
                  )}
                  <p>
                    <small>Операция {e.transactionId}</small>
                  </p>
                </div>
                <strong>{money(e.signedAmountMinor)}</strong>
              </div>
            ))
          ) : (
            <p>За этот период операций нет</p>
          )}
          <NextPage cursor={q.data.nextCursor} query={query} />
        </section>
      )}
    </>
  );
}
