import { WalletView } from "@/views/wallet";
import { companyPage, type PageSearch } from "../../../_providers/page-context";

export default function Wallet({ searchParams }: PageSearch) {
  return companyPage(searchParams, (_, query) => <WalletView query={query} />, ["OWNER", "TRADER"]);
}
