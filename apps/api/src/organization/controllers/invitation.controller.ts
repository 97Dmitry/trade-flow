import {
  Controller,
  Get,
  Query,
  Post,
  Body,
  Delete,
  Param,
  HttpCode,
  HttpStatus,
  NotFoundException,
  ForbiddenException,
  Req,
  Headers,
} from '@nestjs/common';
import { CurrentOrganization } from '../decorators/current-organization.decorator';
import type { AuthRequest } from '../../auth';
import { CreateInvitationDTO } from '../dto/create-invitation.dto';
import { AcceptInvitationDTO } from '../dto/accept-invitation.dto';
import type { CreateInvitationRDO } from '../rdo/create-invitation.rdo';
import type { RevokeInvitationRDO } from '../rdo/revoke-invitation.rdo';
import type { AcceptInvitationRDO } from '../rdo/accept-invitation.rdo';
import { InvitationService } from '../services/invitation.service';
import { InvitationRole } from '../../common/types';
import { PageDTO } from '../../common/page';

@Controller('invitations')
export class InvitationController {
  constructor(private readonly invitationService: InvitationService) {}

  @Get()
  pending(@Req() req: AuthRequest, @Query() q: PageDTO) {
    return this.invitationService.pending(req.organization!.id, q);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @Body() dto: CreateInvitationDTO,
    @CurrentOrganization() org: { id: string; role: string } | null,
    @Req() req: AuthRequest,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
  ): Promise<CreateInvitationRDO> {
    if (!org || !req.user) {
      throw new NotFoundException('Контекст организации не установлен');
    }
    if (org.role !== 'OWNER') {
      throw new ForbiddenException('Только владелец может создавать приглашения');
    }
    const actorId = req.user.id;

    return this.invitationService.create(
      org.id,
      dto.email,
      dto.role as InvitationRole,
      actorId,
      idempotencyKey,
    );
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  async revoke(
    @Param('id') invitationId: string,
    @CurrentOrganization() org: { id: string; role: string } | null,
    @Req() req: AuthRequest,
  ): Promise<RevokeInvitationRDO> {
    if (!org || !req.user) {
      throw new NotFoundException('Контекст организации не установлен');
    }
    if (org.role !== 'OWNER') {
      throw new ForbiddenException('Только владелец может отзывать приглашения');
    }

    await this.invitationService.revoke(invitationId, req.user.id, org.id);
    return { ok: true };
  }

  @Post('accept')
  @HttpCode(HttpStatus.OK)
  async accept(
    @Body() dto: AcceptInvitationDTO,
    @Req() req: AuthRequest,
  ): Promise<AcceptInvitationRDO> {
    const user = req.user;
    if (!user) {
      throw new NotFoundException('Пользователь не авторизован');
    }

    const result = await this.invitationService.accept(dto.token, user.id);
    return {
      orgId: result.orgId,
      orgName: result.orgName,
      role: result.role,
    };
  }
}
