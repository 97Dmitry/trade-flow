import {
  Controller,
  ConflictException,
  Post,
  Body,
  Get,
  Res,
  HttpCode,
  HttpStatus,
  UnauthorizedException,
  Req,
} from "@nestjs/common";
import type { FastifyRequest, FastifyReply } from "fastify";
import { RegisterUser, SignIn, SignOut } from "@tradeflow/identity";
import type { AuthRequest } from "../access/auth-request";
import { cookie, sessionToken } from "./cookie";

import { RegisterDTO } from "./dto/register.dto";
import { LoginDTO } from "./dto/login.dto";
import type { RegisterRDO } from "./rdo/register.rdo";
import type { LoginRDO } from "./rdo/login.rdo";
import type { LogoutRDO } from "./rdo/logout.rdo";
import type { MeRDO } from "./rdo/me.rdo";

@Controller()
export class AuthController {
  constructor(
    private readonly registerUser: RegisterUser,
    private readonly signIn: SignIn,
    private readonly signOut: SignOut,
  ) {}

  @Post("auth/register")
  async register(@Body() dto: RegisterDTO): Promise<RegisterRDO> {
    const user = await this.registerUser.execute({
      displayName: dto.displayName,
      email: dto.email,
      password: dto.password,
    });
    if (!user) throw new ConflictException("Регистрация недоступна");

    const { id, email, displayName, status } = user;

    return { id, email, displayName, status };
  }

  @Post("auth/login")
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: LoginDTO,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Req() req: FastifyRequest,
  ): Promise<LoginRDO> {
    const session = await this.signIn.execute({
      email: dto.email,
      password: dto.password,
      previousToken: sessionToken(req.headers.cookie),
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"],
    });
    if (!session) throw new UnauthorizedException("Неверный email или пароль");
    reply.header("Set-Cookie", cookie(session.token));
    const { userId, email, displayName, csrfToken } = session;

    return { id: userId, email, displayName, csrfToken };
  }

  @Post("auth/logout")
  @HttpCode(HttpStatus.OK)
  async logout(
    @Res({ passthrough: true }) reply: FastifyReply,
    @Req() req: AuthRequest,
  ): Promise<LogoutRDO> {
    if (req.sessionId) await this.signOut.execute(req.sessionId);
    reply.header("Set-Cookie", cookie(""));

    return { ok: true };
  }

  @Get("me")
  me(@Req() req: AuthRequest): MeRDO {
    const user = req.user;

    if (!user) {
      throw new UnauthorizedException("Не авторизован");
    }

    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      csrfToken: req.csrfToken!,
    };
  }
}
