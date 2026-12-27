import type { Schema } from "@/shared/api";
import { decimal, minor } from "@/shared/lib/money";

function localDate(iso?: string | null) {
  if (!iso || iso === "now") return "";

  const d = new Date(iso);

  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function draftFields(initial?: Partial<Schema["Card"]>) {
  return {
    title: initial?.title ?? "",
    description: initial?.description ?? "",
    city: initial?.city ?? "",
    categoryId: initial?.categoryId ?? "",
    quantity: String(initial?.quantity ?? ""),
    unit: initial?.unit ?? "",
    start: decimal(initial?.startMinor),
    step: decimal(initial?.stepMinor),
    duration: String(initial?.durationSeconds ?? ""),
    startsAt: localDate(initial?.startsAt),
  };
}

export type Fields = ReturnType<typeof draftFields>;

function price(raw: string) {
  if (!raw.trim()) return null;

  const amount = minor(raw);
  if (!amount || amount === "0" || BigInt(amount) > 100000000000000n)
    throw Error("Введите положительную цену и шаг в рублях, до двух знаков после запятой.");

  return amount;
}

export function draftValues(d: Fields) {
  return {
    title: d.title.trim(),
    description: d.description.trim() || null,
    city: d.city.trim() || null,
    categoryId: d.categoryId || null,
    unit: d.unit.trim() || null,
    quantity: d.quantity ? Number(d.quantity) : null,
    startMinor: price(d.start),
    stepMinor: price(d.step),
    durationSeconds: d.duration ? Number(d.duration) : null,
    startsAt: d.startsAt ? new Date(d.startsAt).toISOString() : "now",
  };
}
