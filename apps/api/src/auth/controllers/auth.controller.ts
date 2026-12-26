import {
  Controller,
  Post,
  Body,
  Get,
  Res,
  HttpCode,
  HttpStatus,
  UnauthorizedException,
  Req,
} from '@nestjs/common';
import type { FastifyRequest, FastifyReply } from 'fastify';
import type { AuthRequest } from '../auth-request';
import { cookie, sessionToken } from '../cookie';

import { RegisterDTO } from '../dto/register.dto';
import { LoginDTO } from '../dto/login.dto';
import type { RegisterRDO } from '../rdo/register.rdo';
import type { LoginRDO } from '../rdo/login.rdo';
import type { LogoutRDO } from '../rdo/logout.rdo';
import type { MeRDO } from '../rdo/me.rdo';
import { UserService } from '../../user';
import { SessionService } from '../services/session.service';

@Controller()
export class AuthController {
  constructor(
    private readonly userService: UserService,
    private readonly sessionService: SessionService,
  ) {}

  @Post('auth/register')
  async register(@Body() dto: RegisterDTO): Promise<RegisterRDO> {
    const user = await this.userService.register({
      displayName: dto.displayName,
      email: dto.email,
      password: dto.password,
    });
    return {
      id: user.id,
      email: user.email_normalized,
      displayName: user.display_name,
      status: user.status,
    };
  }

  @Post('auth/login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: LoginDTO,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Req() req: FastifyRequest,
  ): Promise<LoginRDO> {
    const user = await this.userService.validatePassword(dto.email, dto.password);
    if (!user) {
      throw new UnauthorizedException('Неверный email или пароль');
    }

    const previous = sessionToken(req.headers.cookie);
    const session = previous && (await this.sessionService.validate(previous));
    if (session) await this.sessionService.revoke(session.id);
    const payload = await this.sessionService.create(user, 12, req.ip, req.headers['user-agent']);
    reply.header('Set-Cookie', cookie(payload.token));
    return {
      id: user.id,
      email: user.email_normalized,
      displayName: user.display_name,
      csrfToken: payload.csrfToken,
    };
  }

  @Post('auth/logout')
  @HttpCode(HttpStatus.OK)
  async logout(
    @Res({ passthrough: true }) reply: FastifyReply,
    @Req() req: AuthRequest,
  ): Promise<LogoutRDO> {
    if (req.sessionId) await this.sessionService.revoke(req.sessionId);
    reply.header('Set-Cookie', cookie(''));
    return { ok: true };
  }

  @Get('me')
  me(@Req() req: AuthRequest): MeRDO {
    const user = req.user;
    if (!user) {
      throw new UnauthorizedException('Не авторизован');
    }
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      csrfToken: req.csrfToken!,
    };
  }
}
