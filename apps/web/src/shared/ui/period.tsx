"use client";
import type { ReactNode } from "react";
import { useAction } from "./request";
import { Button } from "./button";
import { Input } from "./input";

export { readPeriod } from "../lib/period";

export function Period({
  query,
  orgId,
  path,
  children,
  download,
}: {
  query: string;
  orgId: string;
  path: string;
  children?: ReactNode;
  download?: () => Promise<string>;
}) {
  const p = new URLSearchParams(query),
    a = useAction();

  return (
    <form key={query} className="panel stack" action={path}>
      <input type="hidden" name="org" value={orgId} />
      <div className="grid-fields">
        <label>
          С даты
          <Input name="from" type="date" defaultValue={p.get("from") ?? ""} />
        </label>
        <label>
          По дату включительно
          <Input name="to" type="date" defaultValue={p.get("to") ?? ""} />
        </label>
        {children}
      </div>
      <div className="row">
        <Button>Применить</Button>
        <a href={`${path}?org=${encodeURIComponent(orgId)}`}>Сбросить</a>
        {download && (
          <Button
            type="button"
            disabled={a.busy}
            variant="outline"
            onClick={({ currentTarget }) =>
              a.run(async () => {
                const csv = await download();
                if (!currentTarget.isConnected) return;

                const link = document.createElement("a");

                link.href = URL.createObjectURL(
                  new Blob([csv], { type: "text/csv;charset=utf-8" }),
                );
                link.download = `tradeflow-${path.slice(1)}.csv`;
                link.click();
                setTimeout(() => URL.revokeObjectURL(link.href), 1000);
              })
            }
          >
            Скачать CSV
          </Button>
        )}
      </div>
      {a.feedback}
    </form>
  );
}

export function Metrics({ items }: { items: [string, string | number][] }) {
  return (
    <dl className="metrics">
      {items.map(([name, value]) => (
        <div className="panel" key={name}>
          <dt>{name}</dt>
          <dd className="mt-2 text-2xl font-bold amount">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
