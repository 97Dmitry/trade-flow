"use client";
import { useAudit } from "@/entities/audit";
import { useSession } from "@/entities/session";
import { Loading, NextPage, Period, Input } from "@/shared/ui";
import { readPeriod } from "@/shared/lib";
import { useDateFormatter } from "@/shared/lib/client";

export function AuditView({ query }: { query: string }) {
  const date = useDateFormatter();
  const { api, user, org, href } = useSession();
  const p = new URLSearchParams(query);
  const filters = {
    ...readPeriod(p),
    cursor: p.get("cursor") ?? undefined,
    action: p.get("action") || undefined,
  };
  const q = useAudit(api, user.id, org.id, filters);

  return (
    <div className="stack">
      <h1 className="mb-0">Журнал действий</h1>
      <Period path="/audit" query={query} orgId={org.id}>
        <label>
          Код действия
          <Input name="action" defaultValue={filters.action} placeholder="BID_ACCEPTED" />
        </label>
      </Period>
      {!q.data || q.error ? (
        <Loading error={q.error} />
      ) : (
        <section className="panel">
          {!q.data.items.length && <p>Нет событий за этот период</p>}
          {q.data.items.map((e) => (
            <details className="list-item" key={e.id}>
              <summary className="cursor-pointer break-words">
                <time>{date(e.createdAt)}</time> · {e.action}
              </summary>
              <p>Инициатор: {e.actorId ?? "Система"}</p>
              {e.entityType === "auction" ? (
                <a href={href("/auctions/" + e.entityId)}>Лот №{e.entityId.slice(0, 8)}</a>
              ) : (
                <p>
                  {e.entityType}: {e.entityId}
                </p>
              )}
              <pre className="overflow-auto text-sm">{JSON.stringify(e.changes, null, 2)}</pre>
            </details>
          ))}
          <NextPage cursor={q.data.nextCursor} query={query} />
        </section>
      )}
    </div>
  );
}
