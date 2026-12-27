import "server-only";
import { ApiError, type Api } from "@/shared/api";
import { utcRange } from "@/features/report-period";

export async function firstReport(api: Api, query: string, userId: string) {
  const q = new URLSearchParams(query);
  const period = utcRange(q);
  if (!period) return;

  try {
    const summary = await api("get", "/analytics/summary", { query: period });

    return { userId, orgId: q.get("org")!, summary };
  } catch (error) {
    if (error instanceof ApiError && [401, 403, 404].includes(error.status)) throw error;

    // The date picker, other widgets and PostgreSQL report must stay available.
    return;
  }
}
