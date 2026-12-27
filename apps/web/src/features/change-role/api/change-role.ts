import type { roles } from "@/entities/organization";
import type { Api } from "@/shared/api";

export function changeRole(api: Api, userId: string, role: Exclude<keyof typeof roles, "OWNER">) {
  return api("patch", "/members/{userId}", { params: { userId }, body: { role } });
}
