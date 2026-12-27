import { IsOptional, IsString, MaxLength } from "class-validator";
import { TimedPageDTO } from "../../common/page.dto";

export class AuditQueryDTO extends TimedPageDTO {
  @IsOptional() @IsString() @MaxLength(80) action?: string;
}
