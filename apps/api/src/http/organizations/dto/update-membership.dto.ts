import type { InvitationRole } from '@tradeflow/organization';
import { IsString, IsNotEmpty, IsIn } from 'class-validator';

export class UpdateMembershipDTO {
  @IsString()
  @IsNotEmpty()
  @IsIn(['MANAGER', 'TRADER', 'VIEWER'])
  role!: InvitationRole;
}
