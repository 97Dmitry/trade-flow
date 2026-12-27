import {
  Controller,
  Res,
  Post,
  Get,
  Body,
  Param,
  Query,
  Headers,
  ForbiddenException,
  Req,
} from "@nestjs/common";
import { AuctionQueries, PlaceBidHandler } from "@tradeflow/auction";
import type { FastifyReply } from "fastify";
import { receipt } from "../common/command-receipt";
import type { AuthRequest } from "../access/auth-request";
import { PlaceBidDTO } from "./dto/place-bid.dto";
import { GetBidsQueryDTO } from "./dto/get-bids-query.dto";

@Controller("auctions")
export class BidsController {
  constructor(
    private readonly queries: AuctionQueries,
    private readonly bids: PlaceBidHandler,
  ) {}

  @Get(":id/bids")
  getBids(@Param("id") id: string, @Req() req: AuthRequest, @Query() query: GetBidsQueryDTO) {
    return this.queries.history(id, req.user!.id, req.organization!, query);
  }

  @Post(":id/bids")
  async placeBid(
    @Param("id") id: string,
    @Body() body: PlaceBidDTO,
    @Req() req: AuthRequest,
    @Headers("idempotency-key") key: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    if (!req.user || !req.organization) throw new ForbiddenException();

    return receipt(
      reply,
      await this.bids.placeBid({
        auctionId: id,
        actorId: req.user.id,
        orgId: req.organization.id,
        amountMinor: body.amountMinor,
        idempotencyKey: key,
        requestId: req.id,
      }),
    );
  }
}
