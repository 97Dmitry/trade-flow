import { QueryError } from "./query-error";
import { AppDataSource } from "../database/data-source";
import { cursorFor } from "./cursor";

export type Page = { cursor?: string; limit?: number };
export type Period = { from?: string; to?: string };

export function period({ from, to }: Period) {
  if (
    [from, to].some(
      (v) =>
        v !== undefined && (!/(?:Z|[+-]\d\d:\d\d)$/.test(v) || !Number.isFinite(Date.parse(v))),
    ) ||
    (from && to && Date.parse(from) >= Date.parse(to))
  )
    throw new QueryError(
      "VALIDATION_ERROR",
      "Укажите период с часовым поясом и началом раньше конца",
    );

  return [from ?? null, to ?? null];
}

// SQL и порядок параметров задаёт только вызывающий модуль. sort_at остаётся внутри сервиса.
export async function page<T>(
  name: string,
  sql: string,
  params: unknown[],
  query: Page,
  exporting = false,
) {
  if (exporting && (query.limit !== undefined || query.cursor !== undefined))
    throw new QueryError("VALIDATION_ERROR", "Экспорт поддерживает только фильтры");

  const limit = exporting ? 10000 : (query.limit ?? 25);
  const cursor = cursorFor({ name, params }, query.cursor);
  const n = params.length;
  const rows = await AppDataSource.query<(T & { sort_at: Date; id: string })[]>(
    `
      SELECT *
      FROM (${sql}) data
      WHERE (
        $${n + 1}::timestamptz IS NULL
        OR (date_trunc('milliseconds', sort_at), id) < ($${n + 1}, $${n + 2}::uuid)
      )
      ORDER BY date_trunc('milliseconds', sort_at) DESC, id DESC
      LIMIT $${n + 3}
    `,
    [...params, cursor.value ?? null, cursor.id ?? null, limit + 1],
  );
  if (exporting && rows.length > limit)
    throw new QueryError("EXPORT_TOO_LARGE", "Более 10 000 строк. Сузьте период");

  const last = rows[limit - 1];

  return {
    items: rows.slice(0, limit).map(({ sort_at, ...item }) => {
      void sort_at;

      return item as T;
    }),
    nextCursor: rows.length > limit ? cursor.encode(last.sort_at, last.id) : null,
  };
}
