import { useQuery } from "@tanstack/react-query";
import type { Api } from "@/shared/api";

type Scope = { api: Api; user: { id: string }; org: { id: string } };

export function useNotifications(
  { api, user, org }: Scope,
  query: { unread: boolean; cursor?: string },
) {
  return useQuery({
    queryKey: ["notifications", user.id, org.id, query],
    refetchInterval: 5000,
    refetchOnReconnect: "always",
    refetchOnWindowFocus: "always",
    queryFn: ({ signal }) => api("get", "/notifications", { signal, query }),
  });
}
