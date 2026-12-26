import { Module } from '@nestjs/common';
import { CoreModule } from '../core/core.module';
import { UserService } from './services/user.service';
import { PasswordService } from './services/password.service';

@Module({
  imports: [CoreModule],
  providers: [UserService, PasswordService],
  exports: [UserService, PasswordService],
})
export class UserModule {}
