import { IsString, IsNotEmpty } from 'class-validator';

export class AcceptInvitationDTO {
  @IsString()
  @IsNotEmpty()
  token!: string;
}
