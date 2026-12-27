import { IsOptional, IsString, MaxLength } from "class-validator";
import { TimedPageDTO } from "../../common";

export class AuditQueryDTO extends TimedPageDTO {
  @IsOptional() @IsString() @MaxLength(80) action?: string;
}
