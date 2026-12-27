import { BidForm, type BidFormProps } from "@/features/place-bid";
import { SellerPanel } from "./seller-panel";

export function TradingPanel(props: BidFormProps & { readStarted: number }) {
  return props.card.isSeller ? <SellerPanel {...props} /> : <BidForm {...props} />;
}
