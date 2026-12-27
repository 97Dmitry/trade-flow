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
} from "class-validator";

const optional = () =>
  ValidateIf((dto, v) => v !== undefined && !(dto instanceof PatchFieldsDTO && v === null));
export const pricePattern = /^(?:[1-9]\d{0,13}|100000000000000)$/;

class AuctionFieldsDTO<Clear = never> {
  @optional() @IsString() @Length(20, 5000) description?: string | Clear;
  @optional() @IsUUID() categoryId?: string | Clear;
  @optional() @IsString() @Length(2, 80) city?: string | Clear;
  @optional() @IsInt() @Min(1) @Max(1000000) quantity?: number | Clear;
  @optional() @IsString() @Length(1, 20) unit?: string | Clear;
  @optional() @Matches(pricePattern) startMinor?: string | Clear;
  @optional() @Matches(pricePattern) stepMinor?: string | Clear;
  @optional() @IsInt() @Min(120) @Max(604800) durationSeconds?: number | Clear;
  @ValidateIf((_, v) => v !== undefined && v !== "now")
  @IsISO8601({ strict: true })
  @Matches(/T\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/)
  startsAt?: string;
}

export class PatchFieldsDTO extends AuctionFieldsDTO<null> {}

export class CreateAuctionDTO extends AuctionFieldsDTO {
  @IsString() @Length(5, 140) title!: string;
}
