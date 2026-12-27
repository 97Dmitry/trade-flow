import { Price, type Terms } from "../domain";

export interface AuctionFields {
  title?: string;
  description?: string | null;
  categoryId?: string | null;
  city?: string | null;
  quantity?: number | null;
  unit?: string | null;
  startMinor?: string | null;
  stepMinor?: string | null;
  durationSeconds?: number | null;
  startsAt?: string;
}

// Пропущенное поле при редактировании сохраняется. null очищает значение.
export function terms(b: AuctionFields): Partial<Terms> {
  return {
    title: b.title,
    description: b.description,
    categoryId: b.categoryId,
    city: b.city,
    quantity: b.quantity,
    unit: b.unit,
    start: b.startMinor == null ? b.startMinor : Price.parse(b.startMinor),
    step: b.stepMinor == null ? b.stepMinor : Price.parse(b.stepMinor),
    durationSeconds: b.durationSeconds,
    startsAt:
      b.startsAt === undefined ? undefined : b.startsAt === "now" ? null : Date.parse(b.startsAt),
  };
}
