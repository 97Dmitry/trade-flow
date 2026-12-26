import type { Price } from '../value-objects/price';

export type Leader = Readonly<{
  bidId: string;
  orgId: string;
  price: Price;
  ordinal: number;
}>;
