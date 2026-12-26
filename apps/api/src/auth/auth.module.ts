import { Module } from '@nestjs/common';
import { UserModule } from '../user/user.module';
import { CoreModule } from '../core/core.module';
import { RateLimiter } from './guards/rate-limit.guard';
import { SessionService } from './services/session.service';
import { AuthController } from './controllers/auth.controller';

@Module({
  imports: [UserModule, CoreModule],
  providers: [SessionService, RateLimiter],
  exports: [SessionService, RateLimiter],
  controllers: [AuthController],
})
export class AuthModule {}
