import { IsOptional, IsString, IsIn, Matches, IsInt, Min, Max, MaxLength } from "class-validator";
import { Type } from "class-transformer";

export class ListAuctionsQueryDTO {
  @IsOptional()
  @IsString()
  @MaxLength(160)
  q?: string;
  @IsOptional() @IsIn(["SCHEDULED", "LIVE", "SETTLING"]) phase?: "SCHEDULED" | "LIVE" | "SETTLING";

  @IsOptional()
  @IsString()
  @MaxLength(64)
  category?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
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
  @IsIn(["price_asc", "price_desc", "newest", "ending_soon", "relevance"])
  sort?: "ending_soon" | "newest" | "price_asc" | "price_desc" | "relevance";

  @IsOptional()
  @IsString()
  @MaxLength(4096)
  cursor?: string;

  @IsOptional()
  @IsString()
  @MaxLength(924)
  @Matches(
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}(?:,[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}){0,24}$/,
  )
  visibleIds?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
