"use client";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useSession } from "@/entities/session";
import { AuctionFilters } from "@/features/filter-auctions";
import { Button, Link, Loading } from "@/shared/ui";
import { MarketCatalog } from "@/widgets/market-catalog";
import { catalogLocation } from "../model/catalog-params";
import { catalogQueries, restartReason, type CatalogSnapshot } from "../model/catalog-queries";

type Props = { initial: CatalogSnapshot; query: string };

export function MarketplaceView({ initial, query }: Props) {
  const router = useRouter();
  const { api, org, user, href } = useSession();
  const requests = catalogQueries(api, query, user.id, org.id);
  const seed = initial.userId === user.id && initial.orgId === org.id ? initial : undefined;
  const rejected = seed?.lots === null;
  const categories = useQuery({
    ...requests.categories,
    initialData: seed?.categories,
    staleTime: 60_000,
  });
  const lots = useQuery({
    ...requests.lots,
    enabled: (query) => !requests.invalid && !rejected && !restartReason(query.state.error),
    initialData: seed?.lots ?? undefined,
    staleTime: 15_000,
    refetchInterval: 15_000,
  });
  const params = catalogLocation(query);

  params.set("org", org.id);
  const restart = seed?.restart ?? restartReason(lots.error);
  const reset = new URLSearchParams(params);

  reset.delete("cursor");

  return (
    <div className="stack">
      <div className="split">
        <div>
          <p className="kicker">{org.name}</p>
          <h1 className="mb-0">Биржа лотов</h1>
        </div>
        {["OWNER", "MANAGER"].includes(org.role) && (
          <Button asChild>
            <Link href={href("/auctions/new")}>＋ Создать лот</Link>
          </Button>
        )}
      </div>
      {(categories.isPaused || lots.isPaused) && (
        <p role="status">Нет сети. После подключения каталог обновится.</p>
      )}
      {categories.error && <Loading error={categories.error} />}
      {lots.error && !restart && <Loading error={lots.error} />}
      {restart && (
        <p className="panel" role="alert">
          {restart === "SEARCH_CURSOR_EXPIRED"
            ? "Срок просмотра страницы истёк."
            : "Продолжить выдачу с этой страницы не удалось."}{" "}
          <Link href={`/market?${reset}`}>Обновить список</Link>
        </p>
      )}
      {rejected && !restart && (
        <p role="alert">
          Некорректные параметры страницы. Проверьте фильтры и примените их заново.
        </p>
      )}
      <AuctionFilters
        key={query}
        query={params.toString()}
        categories={categories.data?.items ?? []}
        invalid={requests.invalid}
        onApply={(filters) => router.push(`/market?${catalogLocation(filters)}`)}
      />
      <MarketCatalog
        query={params.toString()}
        invalid={requests.invalid}
        page={rejected || lots.error || categories.error ? undefined : lots.data}
      />
      {lots.isLoading && <Loading />}
    </div>
  );
}
