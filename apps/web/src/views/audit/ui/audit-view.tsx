"use client";
import dynamic from "next/dynamic";
import { useState } from "react";
import type { Schema } from "@/shared/api";
import { useAudit } from "@/entities/audit";
import { useSession } from "@/entities/session";
import { Loading, NextPage, Period, Input } from "@/shared/ui";
import { readPeriod } from "@/shared/lib";
import { useDateFormatter } from "@/shared/lib/client";

const AuditDetails = dynamic(() => import("./audit-details"));

function Entry({ event, date }: { event: Schema["Audit"]; date: string }) {
  const [open, setOpen] = useState(false);

  return (
    <details className="list-item" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer break-words">
        <time>{date}</time> · {event.action}
      </summary>
      {open && <AuditDetails event={event} />}
    </details>
  );
}

export function AuditView({ query }: { query: string }) {
  const date = useDateFormatter();
  const { api, user, org } = useSession();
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
            <Entry key={e.id} event={e} date={date(e.createdAt)} />
          ))}
          <NextPage cursor={q.data.nextCursor} query={query} />
        </section>
      )}
    </div>
  );
}
