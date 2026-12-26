import { IsInt, IsString, Length, Min, ValidateIf } from 'class-validator';
import { AuctionFieldsDTO } from './create-auction.dto';
export class EditAuctionDTO extends AuctionFieldsDTO {
  @ValidateIf((_, v) => v !== undefined) @IsString() @Length(5, 140) title?: string;
  @IsInt() @Min(1) expectedVersion!: number;
}
