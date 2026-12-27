import type { Schema } from "@/shared/api";

type Page = Schema["Card"]["bids"];

// Курсор принадлежит самой старой строке, в том числе при перекрытии страниц.
export function mergeBidPages(first: Page, older: Page): Page | null {
  const rows = new Map(older.items.map((bid) => [bid.id, bid]));
  for (const bid of first.items) rows.set(bid.id, bid);
  const items = [...rows.values()].sort((a, b) => b.ordinal - a.ordinal);
  if (items.some((bid, i) => i > 0 && items[i - 1].ordinal !== bid.ordinal + 1)) return null;

  const tail = items.at(-1)?.id === first.items.at(-1)?.id ? first : older;

  return { items, nextCursor: tail.nextCursor };
}

export async function restoreBidPages(
  first: Page,
  older: Page,
  read: (cursor: string) => Promise<Page>,
) {
  let head = first;

  for (;;) {
    const complete = mergeBidPages(head, older);
    if (complete) return complete;

    const cursor = head.nextCursor;
    if (!cursor) throw Error("Не удалось восстановить историю ставок");

    const next = mergeBidPages(head, await read(cursor));

    if (!next || next.items.length <= head.items.length || next.nextCursor === cursor) {
      throw Error("Нарушен порядок истории ставок");
    }

    head = next;
  }
}
