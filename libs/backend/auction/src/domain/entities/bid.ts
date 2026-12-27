import type { Price } from "../value-objects";

export type Leader = Readonly<{
  bidId: string;
  orgId: string;
  price: Price;
  ordinal: number;
}>;
