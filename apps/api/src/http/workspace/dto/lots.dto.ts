import { IsOptional, IsIn } from "class-validator";
import { PageDTO } from "../../common/page.dto";

export class LotsDTO extends PageDTO {
  @IsOptional()
  @IsIn(["SCHEDULED", "LIVE", "SETTLING", "DRAFT", "SOLD", "UNSOLD", "CANCELLED"])
  phase?: string;
}

export class ParticipationsDTO extends LotsDTO {
  @IsOptional() @IsIn(["WON", "LOST", "LEADING", "OUTBID"]) participation?: string;
}
