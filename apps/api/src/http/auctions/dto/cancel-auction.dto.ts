import { IsString, IsNotEmpty, MinLength, MaxLength } from "class-validator";

import { PublishAuctionDTO } from "./publish-auction.dto";

export class CancelAuctionDTO extends PublishAuctionDTO {
  @IsString()
  @IsNotEmpty()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;
}
