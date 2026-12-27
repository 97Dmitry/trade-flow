import type { Api } from "@/shared/api";

export function registerAccount(
  api: Api,
  body: { email: string; password: string; displayName: string },
) {
  return api("post", "/auth/register", { body });
}
