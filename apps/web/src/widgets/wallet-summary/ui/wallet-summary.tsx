"use client";
import { useSession } from "@/entities/session";
import { useHolds, useWallet } from "@/entities/wallet";
import { useDateFormatter } from "@/shared/lib/date";
import { money } from "@/shared/lib/money";
import { Loading, Metrics } from "@/shared/ui";

export function WalletSummary({ query }: { query: string }) {
  const date = useDateFormatter();
  const session = useSession();
  const p = new URLSearchParams(query);
  const w = useWallet(session);
  const h = useHolds(session, p.get("holds") ?? undefined);
  if (!w.data || w.error) return <Loading error={w.error} />;
  if (h.data?.nextCursor) p.set("holds", h.data.nextCursor);

  return (
    <>
      <Metrics
        items={[
          ["Доступно", money(w.data.availableMinor)],
          ["В резерве", money(w.data.heldMinor)],
          ["Всего", money(w.data.totalMinor)],
        ]}
      />
      <section className="panel">
        <h2>Активные резервы</h2>
        {!h.data || h.error ? (
          <Loading error={h.error} />
        ) : h.data.items.length ? (
          h.data.items.map((r) => (
            <div className="split list-item" key={r.id}>
              <a href={session.href("/auctions/" + r.auctionId)}>Лот №{r.auctionId.slice(0, 8)}</a>
              <time>{date(r.createdAt)}</time>
              <strong>{money(r.amountMinor)}</strong>
            </div>
          ))
        ) : (
          <p>Нет активных резервов</p>
        )}
        {h.data?.nextCursor && <a href={"?" + p}>Следующие резервы →</a>}
      </section>
    </>
  );
}
