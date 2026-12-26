import { Module } from '@nestjs/common';
import { CoreModule } from '../core/core.module';
import { OutboxService } from './services/outbox.service';

@Module({
  imports: [CoreModule],
  providers: [OutboxService],
  exports: [OutboxService],
})
export class OutboxModule {}
