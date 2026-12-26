import { Module } from '@nestjs/common';
import { PostingModule } from '../ledger/posting.module';
import { CoreModule } from '../core/core.module';
import { AuditWriteModule } from '../audit/audit-write.module';
import { OutboxModule } from '../outbox/outbox.module';
import { OrganizationService } from './services/organization.service';
import { MembershipService } from './services/membership.service';
import { InvitationService } from './services/invitation.service';
import { OrganizationController } from './controllers/organization.controller';
import { InvitationController } from './controllers/invitation.controller';

@Module({
  imports: [CoreModule, PostingModule, AuditWriteModule, OutboxModule],
  providers: [OrganizationService, MembershipService, InvitationService],
  exports: [MembershipService],
  controllers: [OrganizationController, InvitationController],
})
export class OrganizationModule {}
