import type { Api, Schema } from "@/shared/api";

export async function organizations(api: Api) {
  const result: Schema["Organization"][] = [];
  let cursor: string | undefined;

  do {
    const page = await api("get", "/organizations/mine", { query: { cursor } });

    result.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);

  return result;
}
