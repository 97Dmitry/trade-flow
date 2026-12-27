import { IsOptional, IsIn } from "class-validator";
import { PageDTO } from "../../common/page.dto";

export class NotificationsDTO extends PageDTO {
  @IsOptional() @IsIn(["true", "false"]) unread?: string;
}
