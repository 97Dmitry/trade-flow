"use client";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { phases } from "@/entities/auction";
import { useSession } from "@/entities/session";
import type { Schema } from "@/shared/api";
import { Link, Loading, NextPage, Badge, Button } from "@/shared/ui";
import { useDateFormatter } from "@/shared/lib/client";
import { money } from "@/shared/lib";
import { tabs, workspace } from "../model/workspace";

export function WorkspaceView({
  query,
  initial,
}: {
  query: string;
  initial: { items: Schema["WorkspaceLot"][]; nextCursor: string | null };
}) {
  const router = useRouter();
  const date = useDateFormatter();
  const { api, org, user, href } = useSession();
  const { tab, filters, load } = workspace(api, query);
  const q = useQuery({
    queryKey: ["workspace", user.id, org.id, tab, filters],
    initialData: initial,
    staleTime: 15000,
    refetchOnReconnect: "always",
    refetchInterval: 15000,
    queryFn: ({ signal }) => load(signal),
  });

  return (
    <div className="stack">
      <div className="split">
        <h1 className="mb-0">Мои лоты</h1>
        {["OWNER", "MANAGER"].includes(org.role) && (
          <Button asChild>
            <Link href={href("/auctions/new")}>＋ Создать лот</Link>
          </Button>
        )}
      </div>
      <div className="split">
        <div className="subnav">
          {Object.entries(tabs).map(([v, title]) => (
            <Link
              key={v}
              href={href("/workspace?tab=" + v)}
              aria-current={tab === v ? "page" : undefined}
            >
              {title}
            </Link>
          ))}
        </div>
        <select
          aria-label="Статус"
          value={filters.phase ?? ""}
          onChange={(e) => router.push(href(`/workspace?tab=${tab}&phase=${e.target.value}`))}
        >
          <option value="">Все статусы</option>
          {Object.entries(phases).map(([v, title]) => (
            <option key={v} value={v}>
              {title}
            </option>
          ))}
        </select>
      </div>
      {q.isPaused && <p role="status">Нет сети. После подключения список обновится.</p>}
      {q.error && <Loading error={q.error} />}
      {q.error || !q.data ? (
        !q.error && !q.isPaused && <Loading />
      ) : (
        <section className="panel">
          {!q.data.items.length && <p>Здесь пока нет лотов</p>}
          {q.data.items.map((l) => (
            <div key={l.id} className="split list-item">
              <div>
                <Badge variant="outline">{phases[l.phase]}</Badge>
                <p className="my-1">
                  <Link href={href("/auctions/" + l.id)}>{l.title}</Link>
                </p>
                {l.endsAt && <time>Окончание: {date(l.endsAt)}</time>}
              </div>
              <div>
                <strong>{money(l.amountMinor)}</strong>
                {l.phase === "SOLD" && tab !== "LOST" && (
                  <p>
                    <Link href={href(`/auctions/${l.id}`) + "#deal"}>Сделка →</Link>
                  </p>
                )}
              </div>
            </div>
          ))}
          <NextPage cursor={q.data.nextCursor} query={query} />
        </section>
      )}
    </div>
  );
}
