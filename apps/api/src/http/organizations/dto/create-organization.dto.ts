import { IsString, IsNotEmpty, MinLength, MaxLength } from "class-validator";

export class CreateOrganizationDTO {
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(200)
  name!: string;
}
