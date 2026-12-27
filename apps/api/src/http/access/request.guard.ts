import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  UnsupportedMediaTypeException,
} from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { isUUID } from "class-validator";
import { ResolveSession } from "@tradeflow/identity";
import { OrganizationQueries } from "@tradeflow/organization";
import { allowedOrigins, localDemo, sessionToken } from "../auth/cookie";
import type { AuthRequest } from "./auth-request";
import { RateLimiter } from "./rate-limit.guard";
import { routeAccess } from "./route-access";

@Injectable()
export class RequestGuard implements CanActivate {
  constructor(
    private sessions: ResolveSession,
    private members: OrganizationQueries,
    private limits: RateLimiter,
  ) {}

  async canActivate(ctx: ExecutionContext) {
    const http = ctx.switchToHttp();
    const req = http.getRequest<AuthRequest>();
    const reply = http.getResponse<FastifyReply>();

    reply.header("Cache-Control", "private, no-store").header("X-Request-Id", req.id);
    // Сопоставляем шаблон маршрута Fastify, а не строку URL от клиента.
    const path = req.routeOptions.url?.replace(/^\/api\/v1/, "") ?? "";
    const method = req.method === "HEAD" ? "GET" : req.method;
    const route = `${method} ${path}`;
    const access = routeAccess[route];
    if (!access) throw new NotFoundException();
    if (access === "probe" || access === "metrics") return true;

    const write = method !== "GET";
    const anonymous = access === "anonymous";
    if (!localDemo && (path === "/auth/register" || path.startsWith("/invitations")))
      throw new NotFoundException();

    if (write) {
      if (!allowedOrigins.includes(req.headers.origin ?? ""))
        throw new ForbiddenException({ code: "CSRF_INVALID", message: "Недопустимый Origin" });
      if (
        (anonymous || req.body !== undefined) &&
        !/^application\/json(?:;|$)/i.test(req.headers["content-type"] ?? "")
      )
        throw new UnsupportedMediaTypeException();
    }

    if (anonymous) {
      const ip =
        process.env.TRUST_PROXY_IP === "1" ? String(req.headers["x-real-ip"] ?? req.ip) : req.ip;

      await this.limits.check(path === "/auth/login" ? "login" : "register", ip);

      return true;
    }

    const token = sessionToken(req.headers.cookie);
    const session = token && (await this.sessions.execute(token));
    if (!session || !session.csrfToken) throw new UnauthorizedException();

    // Вкладка может сохранять профиль предыдущего пользователя общей cookie.
    const expected = req.headers["x-expected-user-id"];
    if (expected !== undefined && expected !== session.userId) throw new UnauthorizedException();
    if (write && req.headers["x-csrf-token"] !== session.csrfToken)
      throw new ForbiddenException({
        code: "CSRF_INVALID",
        message: "Недействительный CSRF-токен",
      });
    req.user = {
      id: session.userId,
      email: session.email,
      displayName: session.displayName,
    };
    req.sessionId = session.sessionId;
    req.csrfToken = session.csrfToken;
    if (access === "account") return true;

    const orgId = req.headers["x-organization-id"];
    if (typeof orgId !== "string" || !isUUID(orgId))
      throw new BadRequestException("Нужен X-Organization-Id");

    const m = await this.members.getMembership(req.user.id, orgId);
    if (!m) throw new NotFoundException();
    req.organization = { id: m.orgId, name: m.name, role: m.role };
    if (access !== "member" && !access.includes(m.role)) throw new ForbiddenException();
    if (route === "POST /auctions/:id/bids") await this.limits.check("bid", req.user.id);
    if (path.startsWith("/analytics/")) await this.limits.check("analytics", m.orgId);

    for (const param of Object.values(req.params ?? {})) {
      if (typeof param !== "string" || !isUUID(param)) throw new BadRequestException("Нужен UUID");
    }

    return true;
  }
}
