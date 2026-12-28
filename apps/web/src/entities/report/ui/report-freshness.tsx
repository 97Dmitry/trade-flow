import { useDateFormatter } from "@/shared/lib/client";
import { LoadingRows, message } from "@/shared/ui";
import { status, type ReportMeta } from "../model/freshness";

export function ReportFreshness({ meta }: { meta: ReportMeta }) {
  const format = useDateFormatter();
  const age = meta.measuredAt
    ? Math.max(0, Math.floor((Date.parse(meta.computedAt) - Date.parse(meta.measuredAt)) / 1000))
    : null;

  return (
    <div className={meta.freshness === "caught_up" ? "sync" : "warning"} role="status">
      <p>{status[meta.freshness]}</p>
      {meta.gaps.includes("MISSING_DEADLINE") && (
        <p>
          Для части ставок неизвестен прежний срок торгов. Это влияет на расчёт активности и
          продлений.
        </p>
      )}
      <p>
        Отчёт: {format(meta.computedAt)} · Сверка: {format(meta.lastVerifiedAt)}
        {age !== null && age > 60 && ` · На момент расчёта проверке ${age} с`}
      </p>
    </div>
  );
}

export function ChartState({ error, retry }: { error: unknown; retry: () => void }) {
  return error ? (
    <p role="alert">
      {message(error)}.{" "}
      <button type="button" className="underline" onClick={retry}>
        Повторить запрос
      </button>
    </p>
  ) : (
    <LoadingRows label="Загружаем данные…" />
  );
}
