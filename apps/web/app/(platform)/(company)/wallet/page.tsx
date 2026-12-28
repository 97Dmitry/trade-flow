import { WalletView } from "@/views/wallet";
import { companyPage, staleCursor, type PageSearch } from "../../../_providers/page-context";

export default function Wallet({ searchParams }: PageSearch) {
  return companyPage(
    searchParams,
    async (api, query) => {
      const cursor = new URLSearchParams(query).get("holds") ?? undefined;

      try {
        const [wallet, holds] = await Promise.all([
          api("get", "/wallet", {}),
          api("get", "/wallet/holds", { query: { cursor } }),
        ]);

        return <WalletView query={query} initial={{ wallet, holds }} />;
      } catch (error) {
        return staleCursor(error, query, "holds");
      }
    },
    ["OWNER", "TRADER"],
  );
}
