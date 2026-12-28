import type { Schema } from "@/shared/api";

export type ReportMeta = Schema["AnalyticsSummary"]["meta"];
export const status: Record<ReportMeta["freshness"], string> = {
  caught_up: "Обработаны все поступившие данные на момент проверки",
  lagging: "Обработка отстаёт. Последние операции могли не попасть в отчёт.",
  incomplete: "В аналитике есть пропуски или расхождения. Сверьте суммы с оперативным отчётом.",
  unknown: "Актуальность данных пока не удалось проверить.",
};

export function percent(value: number | null) {
  return value === null ? "—" : `${value.toFixed(2).replace(".", ",")} %`;
}

export function average(amount: string, count: number) {
  if (!count) return null;

  const n = BigInt(count);

  return ((BigInt(amount) + n / 2n) / n).toString();
}

export function scale(value: bigint, max: bigint) {
  const ratio = max === 0n ? 0n : (value * 10000n) / max;

  return `${ratio / 100n}.${String(ratio % 100n).padStart(2, "0")}%`;
}
