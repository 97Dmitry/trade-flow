import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Query,
  Req,
  UnauthorizedException,
} from "@nestjs/common";
import { IsIn, IsISO8601, IsOptional, Matches } from "class-validator";
import { ResolveSession } from "@tradeflow/identity";
import { OrganizationQueries } from "@tradeflow/organization";
import type { AuthRequest } from "../access/auth-request";
import { sessionToken } from "../auth/cookie";
import { AnalyticsClient } from "./analytics.client";

class Period {
  @IsISO8601({ strict: true }) @Matches(/T.*(?:Z|[+-]\d\d:\d\d)$/) from!: string;
  @IsISO8601({ strict: true }) @Matches(/T.*(?:Z|[+-]\d\d:\d\d)$/) to!: string;
}

class Turnover extends Period {
  @IsIn(["buy", "sell"]) side!: "buy" | "sell";
  @IsIn(["day", "month"]) bucket!: "day" | "month";
  @IsOptional() @IsIn(["none", "category"]) groupBy?: "none" | "category";
}

class History {
  @IsOptional() @Matches(/^[1-9]\d{0,15}$/) cursor?: string;
  @IsOptional() @Matches(/^(?:[1-9]\d?|100)$/) limit?: string;
}

@Controller("analytics")
export class AnalyticsController {
  constructor(
    private readonly client: AnalyticsClient,
    private readonly sessions: ResolveSession,
    private readonly members: OrganizationQueries,
  ) {}

  private async checked<T>(req: AuthRequest, load: Promise<T>) {
    const value = await load;
    const token = sessionToken(req.headers.cookie);
    const session = token && (await this.sessions.execute(token));
    if (!session || session.sessionId !== req.sessionId || session.userId !== req.user!.id)
      throw new UnauthorizedException();

    const member = await this.members.getMembership(session.userId, req.organization!.id);
    if (!member) throw new NotFoundException();
    if (member.role !== "OWNER") throw new ForbiddenException();

    return value;
  }

  private period(q: Period) {
    const length = Date.parse(q.to) - Date.parse(q.from);
    if (!(length > 0 && length <= 366 * 86400000))
      throw new BadRequestException("Период должен быть от 1 мс до 366 суток");
  }

  @Get("summary") summary(@Req() req: AuthRequest, @Query() q: Period) {
    this.period(q);

    return this.checked(req, this.client.read(req, "summary", q));
  }

  @Get("turnover") turnover(@Req() req: AuthRequest, @Query() q: Turnover) {
    this.period(q);

    return this.checked(req, this.client.read(req, "turnover", q));
  }

  @Get("activity") activity(@Req() req: AuthRequest, @Query() q: Period) {
    this.period(q);

    return this.checked(req, this.client.read(req, "activity", q));
  }

  @Get("auctions/:id/price-history") history(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Query() q: History,
  ) {
    return this.checked(req, this.client.read(req, "history", q, id));
  }
}
