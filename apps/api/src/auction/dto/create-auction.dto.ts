import {
  IsInt,
  IsISO8601,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

const optional = () => ValidateIf((_, v) => v !== undefined);
export const pricePattern = /^(?:[1-9]\d{0,13}|100000000000000)$/;

export class AuctionFieldsDTO {
  @optional() @IsString() @Length(20, 5000) description?: string;
  @optional() @IsUUID() categoryId?: string;
  @optional() @IsString() @Length(2, 80) city?: string;
  @optional() @IsInt() @Min(1) @Max(1000000) quantity?: number;
  @optional() @IsString() @Length(1, 20) unit?: string;
  @optional() @Matches(pricePattern) startMinor?: string;
  @optional() @Matches(pricePattern) stepMinor?: string;
  @optional() @IsInt() @Min(120) @Max(604800) durationSeconds?: number;
  @ValidateIf((_, v) => v !== undefined && v !== 'now')
  @IsISO8601({ strict: true })
  @Matches(/T\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/)
  startsAt?: string;
}
export class CreateAuctionDTO extends AuctionFieldsDTO {
  @IsString() @Length(5, 140) title!: string;
}
