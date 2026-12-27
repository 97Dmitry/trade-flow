"use client";
import { useQuery } from "@tanstack/react-query";
import { phases } from "@/entities/auction";
import { useSession } from "@/entities/session";
import { Loading, NextPage, Badge, Button } from "@/shared/ui";
import { useDateFormatter } from "@/shared/lib/date";
import { money } from "@/shared/lib/money";

const tabs = {
  SELL: "Мои лоты",
  LEADING: "Лидирую",
  OUTBID: "Перебили",
  WON: "Выиграл",
  LOST: "Проиграл",
};

export function WorkspaceView({ query }: { query: string }) {
  const date = useDateFormatter();
  const { api, org, user, href } = useSession();
  const p = new URLSearchParams(query);

  p.set("org", org.id);
  const tab = Object.hasOwn(tabs, p.get("tab") ?? "")
    ? (p.get("tab") as keyof typeof tabs)
    : "SELL";
  const phase = Object.hasOwn(phases, p.get("phase") ?? "")
    ? (p.get("phase") as keyof typeof phases)
    : undefined;
  const filters = { phase, cursor: p.get("cursor") ?? undefined };
  const q = useQuery({
    queryKey: ["workspace", user.id, org.id, tab, filters],
    refetchOnReconnect: "always",
    refetchInterval: 15000,
    queryFn: ({ signal }) =>
      tab === "SELL"
        ? api("get", "/me/auctions", { query: filters, signal })
        : api("get", "/me/participations", { query: { ...filters, participation: tab }, signal }),
  });

  return (
    <div className="stack">
      <div className="split">
        <h1 className="mb-0">Мои лоты</h1>
        {["OWNER", "MANAGER"].includes(org.role) && (
          <Button asChild>
            <a href={href("/auctions/new")}>＋ Создать лот</a>
          </Button>
        )}
      </div>
      <div className="split">
        <div className="subnav">
          {Object.entries(tabs).map(([v, title]) => (
            <a
              key={v}
              href={href("/workspace?tab=" + v)}
              aria-current={tab === v ? "page" : undefined}
            >
              {title}
            </a>
          ))}
        </div>
        <select
          aria-label="Статус"
          value={phase ?? ""}
          onChange={(e) => location.assign(href(`/workspace?tab=${tab}&phase=${e.target.value}`))}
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
                  <a href={href("/auctions/" + l.id)}>{l.title}</a>
                </p>
                {l.endsAt && <time>Окончание: {date(l.endsAt)}</time>}
              </div>
              <div>
                <strong>{money(l.amountMinor)}</strong>
                {l.phase === "SOLD" && tab !== "LOST" && (
                  <p>
                    <a href={href(`/auctions/${l.id}`) + "#deal"}>Сделка →</a>
                  </p>
                )}
              </div>
            </div>
          ))}
          <NextPage cursor={q.data.nextCursor} query={p.toString()} />
        </section>
      )}
    </div>
  );
}
