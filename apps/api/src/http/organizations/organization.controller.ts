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
} from "@nestjs/common";
import { CurrentOrganization } from "../access/current-organization.decorator";
import type { AuthRequest } from "../access/auth-request";
import { CreateOrganizationDTO } from "./dto/create-organization.dto";
import { UpdateMembershipDTO } from "./dto/update-membership.dto";
import { PageDTO } from "../common/page.dto";
import type { UpdateRoleRDO } from "./rdo/update-role.rdo";
import type { RevokeRDO } from "./rdo/revoke.rdo";
import type { CreateOrganizationRDO } from "./rdo/create-organization.rdo";
import type { ListMembersRDO } from "./rdo/list-members.rdo";
import { membershipView } from "./rdo/membership.rdo";
import type { MyOrganizationsRDO } from "./rdo/my-organizations.rdo";
import { receipt } from "../common/command-receipt";
import type { FastifyReply } from "fastify";
import { OrganizationCommands, OrganizationQueries } from "@tradeflow/organization";

@Controller()
export class OrganizationController {
  constructor(
    private readonly commands: OrganizationCommands,
    private readonly queries: OrganizationQueries,
  ) {}

  @Post("organizations")
  @HttpCode(HttpStatus.CREATED)
  async create(
    @Body() dto: CreateOrganizationDTO,
    @Req() req: AuthRequest,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const user = req.user;

    if (!user) {
      throw new NotFoundException("Пользователь не авторизован");
    }

    const result = await this.commands.createOrganization(dto.name, user.id, idempotencyKey);
    const { id, name, status } = result.body;
    const body: CreateOrganizationRDO = { id, name, status };

    return receipt(reply, { ...result, body });
  }

  @Get("members")
  @HttpCode(HttpStatus.OK)
  async listMembers(
    @CurrentOrganization() org: CurrentOrganization | null,
    @Req() req: AuthRequest,
    @Query() q: PageDTO,
  ): Promise<ListMembersRDO> {
    if (!org || !req.user) {
      throw new NotFoundException("Контекст организации не установлен");
    }

    const { items, nextCursor } = await this.queries.listMembers(org.id, req.user.id, q);

    return { items: items.map(membershipView), nextCursor };
  }

  @Patch("members/:userId")
  @HttpCode(HttpStatus.OK)
  async updateRole(
    @Param("userId") userId: string,
    @Body() dto: UpdateMembershipDTO,
    @CurrentOrganization() org: CurrentOrganization | null,
    @Req() req: AuthRequest,
  ): Promise<UpdateRoleRDO> {
    if (!org || !req.user) {
      throw new NotFoundException("Контекст организации не установлен");
    }

    if (org.role !== "OWNER") {
      throw new ForbiddenException("Только владелец может менять роли");
    }

    const membership = await this.commands.changeRole(org.id, userId, dto.role, req.user.id);

    return {
      id: membership.id,
      userId: membership.userId,
      role: membership.role,
      status: membership.status,
    };
  }

  @Get("organizations/mine")
  @HttpCode(HttpStatus.OK)
  async myOrganizations(@Req() req: AuthRequest, @Query() q: PageDTO): Promise<MyOrganizationsRDO> {
    const user = req.user;

    if (!user) {
      throw new NotFoundException("Пользователь не авторизован");
    }

    const { items, nextCursor } = await this.queries.listOrganizations(user.id, q);

    return {
      items: items.map(({ id, name, role, status }) => ({ id, name, role, status })),
      nextCursor,
    };
  }

  @Delete("members/:userId")
  @HttpCode(HttpStatus.OK)
  async revoke(
    @Param("userId") userId: string,
    @CurrentOrganization() org: CurrentOrganization | null,
    @Req() req: AuthRequest,
  ): Promise<RevokeRDO> {
    if (!org || !req.user) {
      throw new NotFoundException("Контекст организации не установлен");
    }

    if (org.role !== "OWNER") {
      throw new ForbiddenException("Только владелец может отзывать доступ");
    }

    await this.commands.revokeMembership(org.id, userId, req.user.id);

    return { ok: true };
  }
}
