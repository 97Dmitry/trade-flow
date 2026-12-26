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
} from '@nestjs/common';
import { AuctionService } from '../services/auction.service';
import { AuctionQueries } from '../services/auction.queries';
import { BidService } from '../services/bid.service';
import type { FastifyReply } from 'fastify';
import { receipt } from '../../common/receipt';
import { PublishAuctionDTO } from '../dto/publish-auction.dto';
import type { AuthRequest } from '../../auth';
import { CreateAuctionDTO } from '../dto/create-auction.dto';
import { CancelAuctionDTO } from '../dto/cancel-auction.dto';
import { EditAuctionDTO } from '../dto/edit-auction.dto';
import { PlaceBidDTO } from '../dto/place-bid.dto';
import { ListAuctionsQueryDTO } from '../dto/list-auctions-query.dto';
import { GetBidsQueryDTO } from '../dto/get-bids-query.dto';

@Controller('categories')
export class CategoryController {
  constructor(private auctions: AuctionQueries) {}
  @Get() async list() {
    return { items: await this.auctions.categories(), nextCursor: null };
  }
}
@Controller('auctions')
export class AuctionController {
  constructor(
    private readonly auctionService: AuctionService,
    private readonly queries: AuctionQueries,
    private readonly bidService: BidService,
  ) {}

  @Post()
  async createDraft(
    @Body() body: CreateAuctionDTO,
    @Req() req: AuthRequest,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    if (!req.user || !req.organization) throw new ForbiddenException();
    return receipt(
      reply,
      await this.auctionService.execute(req.user.id, req.organization.id, key, {
        kind: 'CREATE_AUCTION',
        body,
      }),
    );
  }

  @Post(':id/publish')
  async publish(
    @Param('id') id: string,
    @Body() body: PublishAuctionDTO,
    @Req() req: AuthRequest,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    if (!req.user || !req.organization) throw new ForbiddenException();
    return receipt(
      reply,
      await this.auctionService.execute(req.user.id, req.organization.id, key, {
        kind: 'PUBLISH_AUCTION',
        id,
        body,
      }),
    );
  }

  @Post(':id/cancel')
  async cancel(
    @Param('id') id: string,
    @Body() body: CancelAuctionDTO,
    @Req() req: AuthRequest,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    if (!req.user || !req.organization) throw new ForbiddenException();
    return receipt(
      reply,
      await this.auctionService.execute(req.user.id, req.organization.id, key, {
        kind: 'CANCEL_AUCTION',
        id,
        body,
      }),
    );
  }

  @Patch(':id')
  async edit(
    @Param('id') id: string,
    @Body() body: EditAuctionDTO,
    @Req() req: AuthRequest,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    if (!req.user || !req.organization) throw new ForbiddenException();
    return receipt(
      reply,
      await this.auctionService.execute(req.user.id, req.organization.id, key, {
        kind: 'EDIT_AUCTION',
        id,
        body,
      }),
    );
  }
  @Get()
  list(@Query() query: ListAuctionsQueryDTO) {
    return this.queries.listAuctions(query);
  }
  @Get(':id')
  getAuction(@Param('id') id: string, @Req() req: AuthRequest) {
    return this.queries.details(id, req.user!.id, req.organization!);
  }
  @Get(':id/bids')
  getBids(@Param('id') id: string, @Req() req: AuthRequest, @Query() query: GetBidsQueryDTO) {
    return this.queries.history(id, req.organization!, query);
  }
  @Post(':id/bids')
  async placeBid(
    @Param('id') id: string,
    @Body() body: PlaceBidDTO,
    @Req() req: AuthRequest,
    @Headers('idempotency-key') key: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    if (!req.user || !req.organization) throw new ForbiddenException();
    return receipt(
      reply,
      await this.bidService.placeBid({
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
