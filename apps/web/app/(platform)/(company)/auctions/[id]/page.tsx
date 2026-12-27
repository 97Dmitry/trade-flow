import { AuctionDetailsView } from "@/views/auction-details";
import { ApiError } from "@/shared/api";
import { loadAuction } from "@/views/auction-details/server";
import { companyPage, type LotPage } from "../../../../_providers/page-context";

export default function Auction({ params, searchParams }: LotPage) {
  return companyPage(searchParams, async (api) => {
    const { id } = await params;

    try {
      return <AuctionDetailsView id={id} initial={await loadAuction(api, id)} />;
    } catch (error) {
      if (error instanceof ApiError && [403, 404].includes(error.status)) {
        return <h1>Нет доступа или объект не найден</h1>;
      }

      throw error;
    }
  });
}
