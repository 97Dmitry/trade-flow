"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Button, Input, Link } from "@/shared/ui";
import { readPeriod } from "@/shared/lib";
import { dates, lastMonth, normalized, utcRange } from "../model/url-state";

export function AnalyticsLink({
  orgId,
  children,
  current,
}: {
  orgId: string;
  children: ReactNode;
  current?: boolean;
}) {
  const router = useRouter();

  return (
    <Link
      href={`/reports/analytics?org=${orgId}`}
      aria-current={current ? "page" : undefined}
      onNavigate={(event) => {
        // Часовой пояс и текущая дата известны только в момент перехода в браузере.
        event.preventDefault();
        const query = new URLSearchParams({ org: orgId, ...lastMonth(new Date()) });

        router.push("/reports/analytics?" + normalized(query, readPeriod(query)));
      }}
    >
      {children}
    </Link>
  );
}

export function ReportPeriod({ query, orgId }: { query: string; orgId: string }) {
  const router = useRouter();
  const q = new URLSearchParams(query);
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    const p = new URLSearchParams(query);

    if (!p.has("from") && !p.has("to")) {
      const initial = lastMonth(new Date());

      p.set("from", initial.from);
      p.set("to", initial.to);
    }

    if (!dates(p)) {
      setInvalid(true);

      return;
    }

    const local = readPeriod(p);
    const range = utcRange(p);

    if (!range || range.from !== local.from || range.to !== local.to) {
      p.set("org", orgId);
      const target = normalized(p, local);

      if (!utcRange(target)) setInvalid(true);
      else router.replace("?" + target + location.hash);
    }
  }, [query, orgId, router]);

  return (
    <form
      className="panel stack"
      key={query}
      onSubmit={(e) => {
        e.preventDefault();
        const values = new FormData(e.currentTarget);

        q.set("from", String(values.get("from")));
        q.set("to", String(values.get("to")));
        q.set("org", orgId);
        const range = normalized(q, readPeriod(q));
        const valid = !!utcRange(range);

        setInvalid(!valid);
        if (valid) router.push("?" + range);
      }}
    >
      <div className="grid-fields">
        <label>
          С даты
          <Input type="date" name="from" required defaultValue={q.get("from") ?? ""} />
        </label>
        <label>
          По дату включительно
          <Input type="date" name="to" required defaultValue={q.get("to") ?? ""} />
        </label>
        <div className="row items-end">
          <Button type="submit">Применить</Button>
          <AnalyticsLink orgId={orgId}>Последние 30 дней</AnalyticsLink>
        </div>
      </div>
      {invalid ? (
        <p role="alert">Укажите обе даты по порядку. Максимальный период — 366 суток.</p>
      ) : (
        <small>Даты указаны в местном времени. В оборот входят только завершённые сделки.</small>
      )}
    </form>
  );
}
