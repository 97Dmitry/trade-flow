import type { InvitationRole } from "@tradeflow/organization";
import { IsString, IsEmail, IsNotEmpty, IsIn } from "class-validator";

export class CreateInvitationDTO {
  @IsEmail()
  @IsNotEmpty()
  email!: string;

  @IsString()
  @IsNotEmpty()
  @IsIn(["MANAGER", "TRADER", "VIEWER"])
  role!: InvitationRole;
}
