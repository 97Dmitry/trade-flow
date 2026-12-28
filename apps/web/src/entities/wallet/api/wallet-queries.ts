import { useQuery } from "@tanstack/react-query";
import type { Api, Schema } from "@/shared/api";
import { latestWallet } from "../model/wallet-version";

type Scope = { api: Api; user: { id: string }; org: { id: string } };
export type WalletSnapshot = {
  wallet: Schema["Wallet"];
  holds: { items: Schema["Hold"][]; nextCursor: string | null };
};
export type StatementFilters = {
  from?: string;
  to?: string;
  kind?: Schema["Entry"]["kind"];
  auctionId?: string;
};

export function useWallet({ api, user, org }: Scope, initialData?: WalletSnapshot["wallet"]) {
  return useQuery({
    queryKey: ["wallet", user.id, org.id],
    initialData,
    staleTime: initialData ? 5000 : 0,
    refetchInterval: 5000,
    structuralSharing: latestWallet,
    queryFn: ({ signal }) => api("get", "/wallet", { signal }),
  });
}

export function useHolds(
  { api, user, org }: Scope,
  cursor?: string,
  initialData?: WalletSnapshot["holds"],
) {
  return useQuery({
    queryKey: ["holds", user.id, org.id, cursor],
    initialData,
    staleTime: initialData ? 5000 : 0,
    refetchInterval: 5000,
    queryFn: ({ signal }) => api("get", "/wallet/holds", { signal, query: { cursor } }),
  });
}

export function useEntries(
  { api, user, org }: Scope,
  query: StatementFilters & { cursor?: string },
) {
  return useQuery({
    queryKey: ["entries", user.id, org.id, query],
    refetchInterval: 15000,
    queryFn: ({ signal }) => api("get", "/wallet/entries", { signal, query }),
  });
}
