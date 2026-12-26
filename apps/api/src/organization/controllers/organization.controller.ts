import {
  Controller,
  Res,
  Query,
  Post,
  Body,
  Get,
  Patch,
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
import { CreateOrganizationDTO } from '../dto/create-organization.dto';
import { UpdateMembershipDTO } from '../dto/update-membership.dto';
import { PageDTO } from '../../common/page';
import type { UpdateRoleRDO } from '../rdo/update-role.rdo';
import type { RevokeRDO } from '../rdo/revoke.rdo';
import { receipt } from '../../common/receipt';
import type { FastifyReply } from 'fastify';
import { OrganizationService } from '../services/organization.service';
import { MembershipService, MembershipRole } from '../services/membership.service';

@Controller()
export class OrganizationController {
  constructor(
    private readonly organizationService: OrganizationService,
    private readonly membershipService: MembershipService,
  ) {}

  @Post('organizations')
  @HttpCode(HttpStatus.CREATED)
  async create(
    @Body() dto: CreateOrganizationDTO,
    @Req() req: AuthRequest,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const user = req.user;
    if (!user) {
      throw new NotFoundException('Пользователь не авторизован');
    }

    return receipt(
      reply,
      await this.organizationService.createOrganization(dto.name, user.id, idempotencyKey),
    );
  }

  @Get('members')
  @HttpCode(HttpStatus.OK)
  async listMembers(
    @CurrentOrganization() org: { id: string; role: string } | null,
    @Req() req: AuthRequest,
    @Query() q: PageDTO,
  ) {
    if (!org || !req.user) {
      throw new NotFoundException('Контекст организации не установлен');
    }
    return this.membershipService.listForOrg(org.id, req.user.id, q);
  }

  @Patch('members/:userId')
  @HttpCode(HttpStatus.OK)
  async updateRole(
    @Param('userId') userId: string,
    @Body() dto: UpdateMembershipDTO,
    @CurrentOrganization() org: { id: string; role: string } | null,
    @Req() req: AuthRequest,
  ): Promise<UpdateRoleRDO> {
    if (!org || !req.user) {
      throw new NotFoundException('Контекст организации не установлен');
    }
    if (org.role !== 'OWNER') {
      throw new ForbiddenException('Только владелец может менять роли');
    }

    const membership = await this.membershipService.updateRole(
      org.id,
      userId,
      dto.role as MembershipRole,
      req.user.id,
    );
    return {
      id: membership.id,
      userId: membership.user_id,
      role: membership.role,
      status: membership.status,
    };
  }

  @Get('organizations/mine')
  @HttpCode(HttpStatus.OK)
  async myOrganizations(@Req() req: AuthRequest, @Query() q: PageDTO) {
    const user = req.user;
    if (!user) {
      throw new NotFoundException('Пользователь не авторизован');
    }
    return this.membershipService.listForUser(user.id, q);
  }

  @Delete('members/:userId')
  @HttpCode(HttpStatus.OK)
  async revoke(
    @Param('userId') userId: string,
    @CurrentOrganization() org: { id: string; role: string } | null,
    @Req() req: AuthRequest,
  ): Promise<RevokeRDO> {
    if (!org || !req.user) {
      throw new NotFoundException('Контекст организации не установлен');
    }
    if (org.role !== 'OWNER') {
      throw new ForbiddenException('Только владелец может отзывать доступ');
    }

    await this.membershipService.revoke(org.id, userId, req.user.id);
    return { ok: true };
  }
}
