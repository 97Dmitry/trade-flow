import { IsString, IsNotEmpty, Matches } from 'class-validator';
import { pricePattern } from './create-auction.dto';

export class PlaceBidDTO {
  @IsString()
  @IsNotEmpty()
  @Matches(pricePattern)
  amountMinor!: string;
}
