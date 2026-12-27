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
} from "@nestjs/common";
import { CurrentOrganization } from "../access/current-organization.decorator";
import type { AuthRequest } from "../access/auth-request";
import { CreateInvitationDTO } from "./dto/create-invitation.dto";
import { AcceptInvitationDTO } from "./dto/accept-invitation.dto";
import type { CreateInvitationRDO } from "./rdo/create-invitation.rdo";
import type { RevokeInvitationRDO } from "./rdo/revoke-invitation.rdo";
import type { AcceptInvitationRDO } from "./rdo/accept-invitation.rdo";
import { OrganizationCommands, OrganizationQueries } from "@tradeflow/organization";
import type { InvitationRDO } from "./rdo/invitation.rdo";
import { PageDTO } from "../common/page.dto";

@Controller("invitations")
export class InvitationController {
  constructor(
    private readonly commands: OrganizationCommands,
    private readonly queries: OrganizationQueries,
  ) {}

  @Get()
  async pending(@Req() req: AuthRequest, @Query() q: PageDTO) {
    if (!req.organization || !req.user) throw new NotFoundException();

    const { items, nextCursor } = await this.queries.listInvitations(
      req.organization.id,
      req.user.id,
      q,
    );

    return {
      items: items.map(({ id, email, role, expiresAt }): InvitationRDO => ({
        id,
        email,
        role,
        expiresAt: expiresAt.toISOString(),
      })),
      nextCursor,
    };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @Body() dto: CreateInvitationDTO,
    @CurrentOrganization() org: CurrentOrganization | null,
    @Req() req: AuthRequest,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
  ): Promise<CreateInvitationRDO> {
    if (!org || !req.user) {
      throw new NotFoundException("Контекст организации не установлен");
    }

    if (org.role !== "OWNER") {
      throw new ForbiddenException("Только владелец может создавать приглашения");
    }

    const actorId = req.user.id;

    const { invitationId, token, message } = await this.commands.inviteMember(
      org.id,
      dto.email,
      dto.role,
      actorId,
      idempotencyKey,
    );

    return { invitationId, token, message };
  }

  @Delete(":id")
  @HttpCode(HttpStatus.OK)
  async revoke(
    @Param("id") invitationId: string,
    @CurrentOrganization() org: CurrentOrganization | null,
    @Req() req: AuthRequest,
  ): Promise<RevokeInvitationRDO> {
    if (!org || !req.user) {
      throw new NotFoundException("Контекст организации не установлен");
    }

    if (org.role !== "OWNER") {
      throw new ForbiddenException("Только владелец может отзывать приглашения");
    }

    await this.commands.revokeInvitation(invitationId, req.user.id, org.id);

    return { ok: true };
  }

  @Post("accept")
  @HttpCode(HttpStatus.OK)
  async accept(
    @Body() dto: AcceptInvitationDTO,
    @Req() req: AuthRequest,
  ): Promise<AcceptInvitationRDO> {
    const user = req.user;

    if (!user) {
      throw new NotFoundException("Пользователь не авторизован");
    }

    const result = await this.commands.acceptInvitation(dto.token, user.id);

    return {
      orgId: result.orgId,
      orgName: result.orgName,
      role: result.role,
    };
  }
}
