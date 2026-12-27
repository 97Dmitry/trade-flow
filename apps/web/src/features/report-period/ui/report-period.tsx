"use client";
import { useEffect, useState } from "react";
import { Button, Input } from "@/shared/ui";
import { readPeriod } from "@/shared/lib";
import { dates, lastMonth, normalized, utcRange } from "../model/url-state";

export function ReportPeriod({ query, orgId }: { query: string; orgId: string }) {
  const q = new URLSearchParams(query);
  const [invalid, setInvalid] = useState(false);

  function navigate(p: URLSearchParams, replace = false) {
    p.set("org", orgId);
    const range = normalized(p, readPeriod(p));

    if (!utcRange(range)) {
      setInvalid(true);

      return;
    }

    if (replace) location.replace("?" + range);
    else location.assign("?" + range);
  }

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
    if (!range || range.from !== local.from || range.to !== local.to) navigate(p, true);
  }, [query, orgId]);

  return (
    <form
      className="panel stack"
      key={query}
      onSubmit={(e) => {
        e.preventDefault();
        const values = new FormData(e.currentTarget);

        q.set("from", String(values.get("from")));
        q.set("to", String(values.get("to")));
        navigate(q);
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
          <a href={`?org=${orgId}`}>Последние 30 дней</a>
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
