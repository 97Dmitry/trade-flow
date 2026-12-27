import {
  Controller,
  Res,
  Post,
  Get,
  Patch,
  Body,
  Param,
  Query,
  Headers,
  ForbiddenException,
  Req,
} from "@nestjs/common";
import { AuctionCommands } from "@tradeflow/auction";
import { AuctionQueries } from "@tradeflow/auction";
import type { FastifyReply } from "fastify";
import { receipt } from "../common/command-receipt";
import { PublishAuctionDTO } from "./dto/publish-auction.dto";
import type { AuthRequest } from "../access/auth-request";
import { CreateAuctionDTO } from "./dto/create-auction.dto";
import { CancelAuctionDTO } from "./dto/cancel-auction.dto";
import { EditAuctionDTO } from "./dto/edit-auction.dto";
import { ListAuctionsQueryDTO } from "./dto/list-auctions-query.dto";
import { CatalogEngine } from "../search/catalog-engine";

@Controller("categories")
export class CategoryController {
  constructor(private auctions: AuctionQueries) {}

  @Get() async list() {
    return { items: await this.auctions.categories(), nextCursor: null };
  }
}

@Controller("auctions")
export class AuctionController {
  constructor(
    private readonly commands: AuctionCommands,
    private readonly queries: AuctionQueries,
    private readonly catalog: CatalogEngine,
  ) {}

  @Post()
  async createDraft(
    @Body() body: CreateAuctionDTO,
    @Req() req: AuthRequest,
    @Headers("idempotency-key") key: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    if (!req.user || !req.organization) throw new ForbiddenException();

    return receipt(
      reply,
      await this.commands.execute(req.user.id, req.organization.id, key, {
        kind: "CREATE_AUCTION",
        body,
      }),
    );
  }

  @Post(":id/publish")
  async publish(
    @Param("id") id: string,
    @Body() body: PublishAuctionDTO,
    @Req() req: AuthRequest,
    @Headers("idempotency-key") key: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    if (!req.user || !req.organization) throw new ForbiddenException();

    return receipt(
      reply,
      await this.commands.execute(req.user.id, req.organization.id, key, {
        kind: "PUBLISH_AUCTION",
        id,
        body,
      }),
    );
  }

  @Post(":id/cancel")
  async cancel(
    @Param("id") id: string,
    @Body() body: CancelAuctionDTO,
    @Req() req: AuthRequest,
    @Headers("idempotency-key") key: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    if (!req.user || !req.organization) throw new ForbiddenException();

    return receipt(
      reply,
      await this.commands.execute(req.user.id, req.organization.id, key, {
        kind: "CANCEL_AUCTION",
        id,
        body,
      }),
    );
  }

  @Patch(":id")
  async edit(
    @Param("id") id: string,
    @Body() body: EditAuctionDTO,
    @Req() req: AuthRequest,
    @Headers("idempotency-key") key: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    if (!req.user || !req.organization) throw new ForbiddenException();

    return receipt(
      reply,
      await this.commands.execute(req.user.id, req.organization.id, key, {
        kind: "EDIT_AUCTION",
        id,
        body,
      }),
    );
  }

  @Get()
  list(@Query() query: ListAuctionsQueryDTO, @Req() req: AuthRequest) {
    return this.catalog.list(query, req);
  }

  @Get(":id")
  getAuction(@Param("id") id: string, @Req() req: AuthRequest) {
    return this.queries.details(id, req.user!.id, req.organization!);
  }
}
