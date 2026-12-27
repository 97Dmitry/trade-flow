"use client";
import { useQuery } from "@tanstack/react-query";
import { useSession } from "@/entities/session";
import { Button, Loading } from "@/shared/ui";
import { MarketCatalog } from "@/widgets/market-catalog";
import { catalogQueries, type CatalogSnapshot } from "../model/catalog-queries";

type Props = { initial: CatalogSnapshot; query: string };

export function MarketplaceView({ initial, query }: Props) {
  const { api, org, user, href } = useSession();
  const requests = catalogQueries(api, query, user.id, org.id);
  const seed = initial.userId === user.id && initial.orgId === org.id ? initial : undefined;
  const rejected = seed?.lots === null;
  const categories = useQuery({
    ...requests.categories,
    initialData: seed?.categories,
    staleTime: 60_000,
    refetchOnReconnect: "always",
  });
  const lots = useQuery({
    ...requests.lots,
    enabled: !requests.invalid && !rejected,
    initialData: seed?.lots ?? undefined,
    staleTime: 15_000,
    refetchInterval: 15_000,
    refetchOnReconnect: "always",
  });
  const params = new URLSearchParams(query);

  params.set("org", org.id);

  return (
    <div className="stack">
      <div className="split">
        <div>
          <p className="kicker">{org.name}</p>
          <h1 className="mb-0">Биржа лотов</h1>
        </div>
        {["OWNER", "MANAGER"].includes(org.role) && (
          <Button asChild>
            <a href={href("/auctions/new")}>＋ Создать лот</a>
          </Button>
        )}
      </div>
      {(categories.isPaused || lots.isPaused) && (
        <p role="status">Нет сети. После подключения каталог обновится.</p>
      )}
      {categories.error && <Loading error={categories.error} />}
      {lots.error && <Loading error={lots.error} />}
      {rejected && (
        <p role="alert">
          Некорректные параметры страницы. Проверьте фильтры и примените их заново.
        </p>
      )}
      <MarketCatalog
        query={params.toString()}
        categories={categories.data?.items ?? []}
        invalid={requests.invalid}
        page={rejected ? undefined : lots.data}
      />
      {lots.isLoading && <Loading />}
    </div>
  );
}
