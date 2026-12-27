import type { Schema } from "@/shared/api";

const clearable = [
  "description",
  "city",
  "categoryId",
  "quantity",
  "unit",
  "startMinor",
  "stepMinor",
  "durationSeconds",
] as const;
type Key = (typeof clearable)[number];
type Draft = Pick<Schema["Card"], Key | "title"> & { startsAt: string };

export function buildDraftPatch(before: Draft, after: Draft, expectedVersion: number) {
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1)
    throw Error("Неизвестна версия черновика");

  const title = after.title?.trim();
  if (!title || title.length < 5 || title.length > 140)
    throw Error("Введите название от 5 до 140 символов");

  const { durationSeconds, startsAt } = after;
  if (
    durationSeconds !== null &&
    (!Number.isInteger(durationSeconds) || durationSeconds < 120 || durationSeconds > 604800)
  )
    throw Error("Продолжительность — от 120 до 604800 целых секунд");
  if (startsAt !== "now" && !Number.isFinite(Date.parse(startsAt)))
    throw Error("Укажите дату начала торгов");

  const patch: Partial<Draft> = {};
  if (title !== before.title) patch.title = title;
  if (startsAt !== before.startsAt) patch.startsAt = startsAt;

  function compare<K extends Key>(key: K) {
    if (after[key] !== before[key]) patch[key] = after[key];
  }

  clearable.forEach(compare);

  return { expectedVersion, ...patch };
}
