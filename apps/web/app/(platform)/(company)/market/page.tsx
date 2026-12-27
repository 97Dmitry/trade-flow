import { redirect } from "next/navigation";
import { MarketplaceView } from "@/views/marketplace";
import { catalogLocation, loadMarketplace } from "@/views/marketplace/server";
import { companyPage, type PageSearch } from "../../../_providers/page-context";

export default function Market({ searchParams }: PageSearch) {
  return companyPage(searchParams, async (api, query, userId) => {
    const location = catalogLocation(query).toString();
    if (location !== query) redirect(`/market?${location}`);

    return (
      <MarketplaceView initial={await loadMarketplace(api, location, userId)} query={location} />
    );
  });
}
