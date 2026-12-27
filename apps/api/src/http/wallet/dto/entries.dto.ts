import { IsOptional, IsIn, IsUUID } from "class-validator";
import { TimedPageDTO } from "../../common/page.dto";

export class EntriesDTO extends TimedPageDTO {
  @IsOptional() @IsIn(["DEMO_CREDIT", "HOLD", "RELEASE", "SETTLE"]) kind?: string;
  @IsOptional() @IsUUID() auctionId?: string;
}
