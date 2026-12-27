import { IsOptional, IsString, IsIn, Matches, IsInt, Min, Max } from "class-validator";
import { Type } from "class-transformer";

export class ListAuctionsQueryDTO {
  @IsOptional()
  @IsString()
  q?: string;
  @IsOptional() @IsIn(["SCHEDULED", "LIVE", "SETTLING"]) phase?: "SCHEDULED" | "LIVE" | "SETTLING";

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsString()
  city?: string;

  @IsOptional()
  @IsString()
  @Matches(/^(0|[1-9]\d{0,14})$/)
  minPriceMinor?: string;

  @IsOptional()
  @IsString()
  @Matches(/^(0|[1-9]\d{0,14})$/)
  maxPriceMinor?: string;

  @IsOptional()
  @IsIn(["price_asc", "price_desc", "newest", "ending_soon"])
  sort?: "ending_soon" | "newest" | "price_asc" | "price_desc";

  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
