import { IsInt, Min } from "class-validator";

export class PublishAuctionDTO {
  @IsInt()
  @Min(1)
  expectedVersion!: number;
}
