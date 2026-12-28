import { phases } from "@/entities/auction";
import { useSession } from "@/entities/session";
import type { Schema } from "@/shared/api";
import { useDateFormatter } from "@/shared/lib/client";
import { money } from "@/shared/lib";
import { Badge, Link, NextPage } from "@/shared/ui";

type Props = {
  query: string;
  invalid: boolean;
  page?: Schema["Catalog"];
};

export function MarketCatalog({ query, invalid, page }: Props) {
  const date = useDateFormatter();
  const { href } = useSession();

  return (
    <>
      {page?.degradation && (
        <p role="status">Упрощённый поиск. Результаты по моделям могут отличаться.</p>
      )}
      {!invalid &&
        page &&
        (page.items.length ? (
          <>
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {page.items.map((lot) => (
                <Link href={href("/auctions/" + lot.id)} className="listing" key={lot.id}>
                  <div className="split">
                    <Badge variant={lot.phase === "LIVE" ? "secondary" : "outline"}>
                      {phases[lot.phase]}
                    </Badge>
                    <small>{lot.city}</small>
                  </div>
                  <div className="grow">
                    <small>
                      {lot.category} · {lot.quantity} {lot.unit}
                    </small>
                    <h2 className="my-2">{lot.title}</h2>
                    <p>{lot.sellerName}</p>
                  </div>
                  <div className="border-t pt-4">
                    <small>
                      {lot.bidCount ? "Текущая" : "Стартовая"} цена · Ставок: {lot.bidCount}
                    </small>
                    <p className="text-2xl font-bold">{money(lot.amountMinor)}</p>
                  </div>
                  <div className="split">
                    <time>
                      {lot.phase === "SCHEDULED"
                        ? "Старт " + date(lot.startsAt)
                        : "До " + date(lot.endsAt)}
                    </time>
                    <span className="text-primary">Открыть →</span>
                  </div>
                </Link>
              ))}
            </div>
          </>
        ) : page.nextCursor ? (
          <p className="panel">Лоты на этой странице больше не подходят под фильтры.</p>
        ) : (
          <p className="panel">
            Открытых лотов по этим условиям нет. <Link href={href("/market")}>Показать все</Link>
          </p>
        ))}
      {!invalid && page && <NextPage cursor={page.nextCursor} query={query} />}
    </>
  );
}
